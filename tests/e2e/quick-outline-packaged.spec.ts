/**
 * Quick Outline (`Go to Heading`), symmetric rail return, zero-shift `#`
 * in-place outline inside Quick Open, mutual exclusion across sheets, and the
 * full-height right-edge outline spine with hysteresis capture in the packaged app.
 */

import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { packagedExecutable } from './packaged-app';

async function invokeMenu(app: ElectronApplication, id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    const find = (items: Electron.MenuItem[]): Electron.MenuItem | null => {
      for (const item of items) {
        if (item.id === itemId) return item;
        const nested = item.submenu ? find(item.submenu.items) : null;
        if (nested) return nested;
      }
      return null;
    };
    const found = find(Menu.getApplicationMenu()!.items);
    if (!found) throw new Error(`missing menu item: ${itemId}`);
    found.click();
  }, id);
}

const activeTag = (page: Page) => page.evaluate(() => {
  const el = document.activeElement;
  if (!el) return 'null';
  if (el.classList.contains('ProseMirror')) return 'ProseMirror';
  return el.getAttribute('data-testid') ?? el.tagName;
});

const NOTE = [
  '# Runtime Guide',
  '',
  'Opening overview paragraph with #tag-alpha.',
  '',
  '## Control Plane',
  '',
  ...Array.from({ length: 12 }, () => 'Control plane routing and session lease management across nodes.'),
  '',
  '### Token Issuance',
  '',
  ...Array.from({ length: 12 }, () => 'Short-lived workspace tokens scoped to the opened directory.'),
  '',
  '## Storage Engine',
  '',
  ...Array.from({ length: 12 }, () => 'Atomic temp-file writes and incremental index updates.'),
  '',
  '### Snapshot Recovery',
  '',
  ...Array.from({ length: 12 }, () => 'Conflict detection when an external tool modifies the file on disk.'),
].join('\n');

test('expands # outline in place inside Quick Open with zero window shift, and transforms the full-height right spine in place with hysteresis capture', async () => {
  const workspace = path.join(process.cwd(), 'test-results', 'quick-outline-e2e');
  await rm(workspace, { recursive: true, force: true });
  const folder = path.join(workspace, 'notes');
  const file = path.join(folder, 'guide.md');
  await mkdir(folder, { recursive: true });
  await mkdir(path.join(workspace, 'user-data'), { recursive: true });
  await writeFile(file, `${NOTE}\n`, 'utf8');
  await writeFile(path.join(folder, 'sibling.md'), '# Sibling\n\nAnother note.\n', 'utf8');

  const app = await electron.launch({
    executablePath: packagedExecutable(),
    args: [`--user-data-dir=${path.join(workspace, 'user-data')}`, `--folder=${folder}`, `--open=${file}`],
  });
  try {
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForSelector('[data-testid="noto-editor"]', { state: 'visible', timeout: 30_000 });

    if (!(await page.getByTestId('file-tree').isVisible())) {
      await invokeMenu(app, 'toggle-sidebar');
    }
    await expect(page.getByTestId('file-tree')).toBeVisible();

    // 1. Right-edge spine spans the full height of `.workspace-layout` at rest (`width: 30px`) and hides when Rail Outline is open.
    await expect(page.getByTestId('outline-spine')).toBeVisible();
    await expect(page.getByTestId('outline-spine-card')).toBeHidden();
    const restGeometry = await page.evaluate(() => {
      const layout = document.querySelector('.workspace-layout')!.getBoundingClientRect();
      const spine = document.querySelector('[data-testid="outline-spine"]')!.getBoundingClientRect();
      return {
        fullHeight: Math.abs(spine.height - layout.height) <= 1,
        restingWidth: Math.round(spine.width),
      };
    });
    expect(restGeometry).toEqual({ fullHeight: true, restingWidth: 28 });

    await invokeMenu(app, 'toggle-outline');
    await expect(page.getByTestId('outline-panel')).toBeVisible();
    await expect(page.getByTestId('outline-spine')).toHaveCount(0);

    // 2. Smart return: toggling Outline (`⌃2`) or Changes (`⌃3`) a second time returns directly to Files instead of closing the rail.
    await invokeMenu(app, 'toggle-outline');
    await expect(page.getByTestId('file-tree')).toBeVisible();
    await expect(page.getByTestId('outline-spine')).toBeVisible();

    await invokeMenu(app, 'toggle-changes');
    await expect(page.getByTestId('rail-plugin-view')).toHaveAttribute('data-page', 'dev.lr00rl.noto.changes:changes');
    await invokeMenu(app, 'toggle-changes');
    await expect(page.getByTestId('file-tree')).toBeVisible();

    // 2b. Zero scroll jitter at rest: a scroll that lights another tick moves no tick.
    // The lit one is drawn 1.35 times as tall about its own middle (`scale`, never
    // `height`), so its top edge moves a quarter of a pixel as it lights; where each
    // tick sits is its middle, which nothing may shift. The wheel is the reader's, so
    // the scroll lights the section it reaches; it is measured once the light has moved
    // and its scale has finished.
    const tickMiddles = () => page.evaluate(async () => {
      const ticks = [...document.querySelectorAll<HTMLElement>('.outline-spine-tick')];
      await Promise.all(ticks.flatMap((tick) => tick.getAnimations()).map((animation) => animation.finished));
      return ticks.map((tick) => {
        const box = tick.getBoundingClientRect();
        return Math.round((box.top + box.height / 2) * 100) / 100;
      });
    });
    const litTick = () => page.evaluate(() =>
      [...document.querySelectorAll('.outline-spine-tick')].findIndex((tick) => tick.classList.contains('is-current')));
    const litBefore = await litTick();
    const middlesBefore = await tickMiddles();
    await page.mouse.move(700, 400);
    await page.mouse.wheel(0, 480);
    await expect.poll(litTick).not.toBe(litBefore);
    expect(await tickMiddles()).toEqual(middlesBefore);

    // 3. Typing `#` in Quick Open (`⌘P`) expands the outline IN PLACE inside Quick Open with ZERO window shift!
    await invokeMenu(app, 'quick-open');
    await expect(page.getByTestId('quick-open')).toBeVisible();
    // Wait for `noto-arrive` (`scale: 0.98 -> 1`) to finish: a slow runner was
    // still mid-scale after a fixed 140 ms, and measured the sheet 0.2% small.
    await page.getByTestId('quick-open').evaluate((sheet) =>
      Promise.all(sheet.getAnimations({ subtree: true })
        .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
        .map((animation) => animation.finished)));
    const boxBefore = await page.getByTestId('quick-open').boundingBox();
    expect(boxBefore).not.toBeNull();

    await page.getByTestId('quick-input').fill('#');
    await expect(page.getByTestId('quick-open')).toBeVisible();
    await expect(page.getByTestId('quick-outline')).toHaveCount(0);
    await expect(page.getByTestId('quick-heading')).toHaveCount(5);

    const boxAfter = await page.getByTestId('quick-open').boundingBox();
    expect(boxAfter).toEqual(boxBefore); // Exact 0px top/left/width/height shift!

    // Filtering inside `#` narrows headings with breadcrumb and jumps on Enter.
    await page.getByTestId('quick-input').fill('#Token');
    await expect(page.getByTestId('quick-heading')).toHaveCount(1);
    await expect(page.getByTestId('quick-heading').first()).toContainText('Control Plane');

    // Backspace back to empty restores file list in the exact same Quick Open frame.
    await page.getByTestId('quick-input').fill('');
    await expect(page.getByTestId('quick-heading')).toHaveCount(0);
    await expect(page.getByTestId('quick-result').first()).toBeVisible();

    // And `#` in Text tab still searches content rather than headings.
    await page.getByTestId('quick-tab-content').click();
    await page.getByTestId('quick-input').fill('#tag-alpha');
    await expect(page.getByTestId('quick-heading')).toHaveCount(0);
    await expect(page.getByTestId('quick-match')).toHaveCount(1);
    await page.keyboard.press('Escape');

    // 4. Standalone `⌃O` (`quick-outline`) still works directly and restores focus on toggle-off.
    await page.locator('.ProseMirror:visible').click();
    await invokeMenu(app, 'quick-outline');
    await expect(page.getByTestId('quick-outline')).toBeVisible();
    await invokeMenu(app, 'quick-outline');
    await expect(page.getByTestId('quick-outline')).toHaveCount(0);
    await expect.poll(() => activeTag(page)).toBe('ProseMirror');

    // 5. Hovering the right-edge spine transforms it in place into a full-height panel (`256px` panel + `56px` left hysteresis buffer = `312px`),
    // stays open when the pointer drifts slightly left into the buffer, and closes only once the pointer moves well left back into the prose.
    await page.getByTestId('outline-spine-ticks').hover();
    await expect(page.getByTestId('outline-spine-card')).toBeVisible();
    await page.waitForTimeout(140);
    const expandedGeometry = await page.evaluate(() => {
      const spine = document.querySelector('[data-testid="outline-spine"]')!.getBoundingClientRect();
      const card = document.querySelector('[data-testid="outline-spine-card"]')!.getBoundingClientRect();
      const layout = document.querySelector('.workspace-layout')!.getBoundingClientRect();
      return {
        zoneWidth: Math.round(spine.width),
        cardWidth: Math.round(card.width),
        cardLeft: Math.round(card.left),
        spineLeft: Math.round(spine.left),
        midY: Math.round(layout.top + layout.height / 2),
        fullHeight: Math.abs(card.height - layout.height) <= 1,
      };
    });
    expect({
      zoneWidth: expandedGeometry.zoneWidth,
      cardWidth: expandedGeometry.cardWidth,
      fullHeight: expandedGeometry.fullHeight,
    }).toEqual({ zoneWidth: 316, cardWidth: 260, fullHeight: true });

    // Drift 35px left of the 256px card (inside the 56px hysteresis zone): stays open!
    await page.mouse.move(expandedGeometry.cardLeft - 35, expandedGeometry.midY);
    await expect(page.getByTestId('outline-spine-card')).toBeVisible();

    // Click an item to jump while keeping Files untouched.
    await page.getByTestId('outline-spine-item').filter({ hasText: 'Snapshot Recovery' }).click();
    await expect(page.locator('.ProseMirror h3', { hasText: 'Snapshot Recovery' })).toHaveClass(/noto-active-block/);
    await expect(page.getByTestId('file-tree')).toBeVisible();

    // Move well left into the prose (`spineLeft - 80`): cleanly collapses back to implicit ticks!
    await page.mouse.move(expandedGeometry.spineLeft - 80, expandedGeometry.midY);
    await expect(page.getByTestId('outline-spine-card')).toBeHidden();
    await expect(page.getByTestId('outline-spine-ticks')).toBeVisible();
  } finally {
    await app.close();
  }
});
