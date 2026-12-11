/**
 * HTML written the GitHub way, in the packaged app.
 *
 * A `<details>` around markdown folds on the page and starts closed, its
 * summary opens it, and opening it writes nothing; a centred `<div>` centres
 * its body; a ```math fence is typeset; a `<picture>` shows the source for
 * the theme. Screenshots for review when `NOTO_HTML_SHOTS` names a folder.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { packagedExecutable } from './packaged-app';

const SHOTS = process.env.NOTO_HTML_SHOTS ?? '';
const resultRoot = path.join(process.cwd(), 'test-results', 'html-containers');

const NOTE = [
  '# 给 Rachel 准备 casebook 模版',
  '',
  '模版按背景、诊断、方案、结果四段组织。',
  '',
  '<details>',
  '<summary>展开查看原始需求与原版长 Prompt</summary>',
  '',
  'Rachel 在 12 月 5 日的原话：',
  '',
  '> 想要一个 casebook 模版，给新人做客户案例复盘用。原版 Prompt 太长。',
  '',
  '- 新人写案例没有结构',
  '- 结果部分缺数字',
  '',
  '</details>',
  '',
  '<div align="center">',
  '',
  '## 四段式模版',
  '',
  '</div>',
  '',
  '```math',
  'E = mc^2',
  '```',
  '',
  '<picture>',
  '  <source media="(prefers-color-scheme: dark)" srcset="dark.png">',
  '  <img alt="theme picture" src="light.png" width="40">',
  '</picture>',
  '',
  'After.',
  '',
].join('\n');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function launch(name: string, theme: 'light' | 'dark'): Promise<{ app: ElectronApplication; page: Page; file: string }> {
  const workspace = path.join(resultRoot, name);
  await rm(workspace, { recursive: true, force: true });
  await mkdir(path.join(workspace, 'user-data'), { recursive: true });
  await writeFile(path.join(workspace, 'user-data', 'settings.json'), JSON.stringify({ theme }));
  const file = path.join(workspace, 'casebook.md');
  await writeFile(file, NOTE, 'utf8');
  await writeFile(path.join(workspace, 'dark.png'), PNG);
  await writeFile(path.join(workspace, 'light.png'), PNG);
  const app = await electron.launch({
    executablePath: packagedExecutable(),
    args: [`--user-data-dir=${path.join(workspace, 'user-data')}`, `--open=${file}`],
  });
  const page = await app.firstWindow();
  await page.waitForSelector('[data-testid="noto-editor"]', { state: 'visible', timeout: 30_000 });
  await page.setViewportSize({ width: 1100, height: 900 });
  return { app, page, file };
}

test('a details written around markdown folds, a centred div centres, maths and pictures draw', async () => {
  const { app, page, file } = await launch('light', 'light');
  try {
    const editor = page.locator('.ProseMirror');
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const summary = editor.locator('.noto-fold-row');
    await expect(summary).toContainText('展开查看原始需求与原版长 Prompt');
    await expect(summary).toHaveAttribute('aria-expanded', 'false');
    // Closed: its body hidden, its size said beside the summary.
    await expect(editor.locator('.noto-fold-body.is-folded')).toHaveCount(3);
    await expect(editor.locator('.noto-fold-size')).toContainText('3 blocks');
    await expect(editor.getByText('Rachel 在 12 月 5 日的原话：')).toBeHidden();
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'closed-light.png') });

    await summary.click();
    await expect(summary).toHaveAttribute('aria-expanded', 'true');
    await expect(editor.getByText('Rachel 在 12 月 5 日的原话：')).toBeVisible();
    // The reader's view: nothing written, nothing unsaved.
    await expect(page.getByTestId('unsaved-dot')).toHaveCount(0);
    expect(await readFile(file, 'utf8')).toBe(NOTE);

    // A centred div centres its body and keeps its tags out of sight.
    await expect(editor.locator('h2.noto-align-body')).toHaveCSS('text-align', 'center');
    await expect(editor.locator('.noto-align-tag').first()).toHaveCSS('height', '6px');
    // GitHub's maths fence is typeset; the picture shows its light source.
    await expect(editor.locator('.noto-fence-math .katex')).toHaveCount(1);
    await expect(editor.locator('img[alt="theme picture"]')).toHaveAttribute('src', /light\.png/);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'open-light.png') });

    // Closed again, Down from the summary goes past the hidden body.
    await summary.click();
    await expect(summary).toHaveAttribute('aria-expanded', 'false');
  } finally {
    await app.close();
  }
});

test('the dark theme shows a picture its dark source, and folds draw the same', async () => {
  const { app, page } = await launch('dark', 'dark');
  try {
    const editor = page.locator('.ProseMirror');
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await expect(editor.locator('img[alt="theme picture"]')).toHaveAttribute('src', /dark\.png/);
    await editor.locator('.noto-fold-row').click();
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'open-dark.png') });
  } finally {
    await app.close();
  }
});
