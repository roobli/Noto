/**
 * Two fingers across a Mac trackpad: the renderer's half, in the packaged app.
 *
 * macOS's own swipe tracker cannot be driven from here, so what it would say
 * is sent down the real channels from main, and the renderer's answers are
 * read where main would read them. What is pinned: the renderer lets a swipe
 * over prose go the ways the trail goes and keeps one over a table that
 * scrolls sideways; a swipe the tracker completes steps the trail once, with
 * the cue in and then gone; and one it cancels leaves the note where it was.
 */

import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { packagedExecutable } from './packaged-app';

/** Eight columns, each holding a name that cannot break: wider than the page, so the table scrolls sideways. */
const WIDE_ROW = `| ${Array.from({ length: 8 }, (_, i) => `\`an_identifier_too_long_to_break_${i}\``).join(' | ')} |`;
const WIDE_TABLE = [`| ${Array.from({ length: 8 }, (_, i) => `c${i}`).join(' | ')} |`, `| ${Array.from({ length: 8 }, () => '-').join(' | ')} |`, WIDE_ROW].join('\n');

async function launch(): Promise<{ app: ElectronApplication; page: Page }> {
  const workspace = path.join(process.cwd(), 'test-results', 'trackpad-swipe');
  await rm(workspace, { recursive: true, force: true });
  const folder = path.join(workspace, 'notes');
  await mkdir(path.join(workspace, 'user-data'), { recursive: true });
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, 'alpha.md'), '# Alpha\n\nThe first note.\n', 'utf8');
  await writeFile(path.join(folder, 'beta.md'), `# Beta\n\nThe second note.\n\n${WIDE_TABLE}\n`, 'utf8');
  const app = await electron.launch({
    executablePath: packagedExecutable(),
    args: [`--user-data-dir=${path.join(workspace, 'user-data')}`, `--folder=${folder}`, `--open=${path.join(folder, 'alpha.md')}`],
  });
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1200, height: 760 });
  await page.waitForSelector('[data-testid="noto-editor"]', { state: 'visible', timeout: 30_000 });
  // The renderer's answers, caught where main hears them.
  await app.evaluate(({ ipcMain }) => {
    const answers: unknown[] = [];
    (globalThis as { __swipeAnswers?: unknown[] }).__swipeAnswers = answers;
    ipcMain.on('noto:v1:workspace:swipe-answer', (_event, value) => { answers.push(value); });
  });
  return { app, page };
}

const send = (app: ElectronApplication, channel: 'swipe-query' | 'swipe', value: Record<string, unknown>) =>
  app.evaluate(({ BrowserWindow }, message) => {
    BrowserWindow.getAllWindows()[0]!.webContents.send(`noto:v1:workspace:${message.channel}`, { version: 1, ...message.value });
  }, { channel, value });

const answers = (app: ElectronApplication) => app.evaluate(() => (globalThis as { __swipeAnswers?: unknown[] }).__swipeAnswers!.splice(0));

async function centre(page: Page, selector: string): Promise<{ x: number; y: number }> {
  const box = (await page.locator(selector).first().boundingBox())!;
  return { x: box.x + Math.min(40, box.width / 2), y: box.y + box.height / 2 };
}

test('a trackpad swipe goes along the trail over prose, keeps clear of a wide table, and steps once', async () => {
  const { app, page } = await launch();
  try {
    await page.getByTestId('tree-file').filter({ hasText: 'beta' }).click();
    await expect(page.locator('.titlebar')).toContainText('beta.md');

    // Over prose: back, since alpha is behind; nothing ahead yet.
    await send(app, 'swipe-query', { serial: 1, ...await centre(page, '.canvas-slot:not([hidden]) .ProseMirror > p') });
    await expect.poll(() => answers(app)).toEqual([{ version: 1, serial: 1, back: true, forward: false }]);

    // Over the table, which scrolls sideways: the gesture is the table's.
    await expect.poll(() => page.locator('.canvas-slot:not([hidden]) .noto-table-scroll').evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
    await send(app, 'swipe-query', { serial: 2, ...await centre(page, '.canvas-slot:not([hidden]) .noto-table-scroll td') });
    await expect.poll(() => answers(app)).toEqual([{ version: 1, serial: 2, back: false, forward: false }]);

    // The tracker's reports for a swipe that completes: the cue comes in, then one step back.
    await send(app, 'swipe', { phase: 'began', amount: 0.02, complete: false });
    await send(app, 'swipe', { phase: 'changed', amount: 0.3, complete: false });
    const cue = page.getByTestId('swipe-cue');
    await expect(cue).toHaveAttribute('data-way', 'back');
    await expect(cue).toHaveAttribute('data-state', 'tracking');
    for (const amount of [0.6, 0.8, 1]) await send(app, 'swipe', { phase: 'ended', amount, complete: false });
    await expect(page.locator('.titlebar')).toContainText('alpha.md');
    await expect(cue).toHaveAttribute('data-state', 'done');
    await send(app, 'swipe', { phase: 'ended', amount: 1, complete: true });
    await expect(cue).toHaveCount(0);
    // Stepped once, so beta is ahead now and nothing behind.
    await expect(page.getByTestId('nav-forward')).toBeEnabled();
    await expect(page.getByTestId('nav-back')).toBeDisabled();

    // One the tracker cancels goes nowhere, and its cue leaves even without the last report.
    await send(app, 'swipe', { phase: 'began', amount: -0.05, complete: false });
    await send(app, 'swipe', { phase: 'changed', amount: -0.2, complete: false });
    await expect(cue).toHaveAttribute('data-way', 'forward');
    await send(app, 'swipe', { phase: 'cancelled', amount: -0.1, complete: false });
    await expect(cue).toHaveCount(0);
    await expect(page.locator('.titlebar')).toContainText('alpha.md');
  } finally {
    await app.close();
  }
});
