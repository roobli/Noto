import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { packagedExecutable, placeCaret } from './packaged-app';

const resultRoot = path.join(process.cwd(), 'test-results', 'width-keys');

const NOTE = '# Title\n\nA paragraph.\n\n- first\n- second\n\nBetween.\n\n1. one\n2. two\n\nAnd.\n\n- [ ] task\n- [ ] subtask\n\n```ts\nfunction work() {\n  const a = 1;\n  const b = 2;\n}\n```\n';

async function launch(name: string): Promise<{ app: ElectronApplication; page: Page }> {
  const workspace = path.join(resultRoot, name);
  await rm(workspace, { recursive: true, force: true });
  await mkdir(path.join(workspace, 'user-data'), { recursive: true });
  const file = path.join(workspace, 'note.md');
  await writeFile(file, NOTE, 'utf8');
  const app = await electron.launch({
    executablePath: packagedExecutable(),
    args: [`--user-data-dir=${path.join(workspace, 'user-data')}`, `--open=${file}`],
  });
  const page = await app.firstWindow();
  await page.waitForSelector('[data-testid="noto-editor"]', { state: 'visible', timeout: 30_000 });
  await page.setViewportSize({ width: 1280, height: 800 });
  return { app, page };
}

const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const widthMode = (page: Page) => page.evaluate(() =>
  document.documentElement.getAttribute('data-width-mode'));

test.describe('Command and a bracket', () => {
  test('walks the page width when the caret is not in a list', async () => {
    const { app, page } = await launch('width');
    try {
      await placeCaret(page, page.locator('.ProseMirror > p').first());
      expect(await widthMode(page)).toBe('default');

      await page.keyboard.press(`${mod}+BracketRight`);
      await expect.poll(() => widthMode(page)).toBe('wide');
      await page.keyboard.press(`${mod}+BracketRight`);
      await expect.poll(() => widthMode(page)).toBe('full');
      // A ring, so the chord never lands on nothing.
      await page.keyboard.press(`${mod}+BracketRight`);
      await expect.poll(() => widthMode(page)).toBe('default');

      await page.keyboard.press(`${mod}+BracketLeft`);
      await expect.poll(() => widthMode(page)).toBe('full');
    } finally {
      await app.close();
    }
  });

  test('steps the page width in a list too, and leaves indenting to Tab', async () => {
    const { app, page } = await launch('list');
    try {
      const nested = page.locator('.ProseMirror li ul li, .ProseMirror li ol li');
      await placeCaret(page, page.locator('.ProseMirror ul > li').nth(1));
      expect(await widthMode(page)).toBe('default');

      // The brackets mean the page width here as anywhere, and nest nothing.
      await page.keyboard.press(`${mod}+BracketRight`);
      await expect.poll(() => widthMode(page)).toBe('wide');
      await expect(nested).toHaveCount(0);
      await page.keyboard.press(`${mod}+BracketLeft`);
      await expect.poll(() => widthMode(page)).toBe('default');

      // Tab indents a bulleted item, a numbered one and a task; Shift-Tab brings each back.
      for (const item of ['second', 'two', 'subtask']) {
        await placeCaret(page, page.locator('.ProseMirror li', { hasText: item }).last());
        await page.keyboard.press('Tab');
        await expect(nested).toHaveCount(1);
        await expect(nested.first()).toContainText(item);
        await page.keyboard.press('Shift+Tab');
        await expect(nested).toHaveCount(0);
      }
      expect(await widthMode(page)).toBe('default');
    } finally {
      await app.close();
    }
  });

  test('shows the chord on the View menu without taking it from the note or the sheets', async () => {
    const { app } = await launch('menu');
    try {
      const items = await app.evaluate(({ Menu }) => {
        const out: { id: string; accelerator: string | null; registered: boolean }[] = [];
        const walk = (list: Electron.MenuItem[]) => {
          for (const item of list) {
            if (item.id === 'widen' || item.id === 'narrow') {
              out.push({
                id: item.id,
                accelerator: item.accelerator ?? null,
                registered: item.registerAccelerator,
              });
            }
            if (item.submenu) walk(item.submenu.items);
          }
        };
        const menu = Menu.getApplicationMenu();
        if (menu) walk(menu.items);
        return out;
      });
      expect(items).toEqual([
        { id: 'widen', accelerator: 'CmdOrCtrl+]', registered: false },
        { id: 'narrow', accelerator: 'CmdOrCtrl+[', registered: false },
      ]);
    } finally {
      await app.close();
    }
  });

  test('batch-indents and batch-outdents selected lines inside a code block with Tab and Shift+Tab without losing focus', async () => {
    const { app, page } = await launch('code-tab');
    try {
      const code = page.locator('.ProseMirror pre.noto-fence code.noto-fence-code');
      await placeCaret(page, code);
      // Select across `const a = 1;\n  const b = 2;` inside the code block
      await code.evaluate((el) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const nodes: Text[] = [];
        while (walker.nextNode()) nodes.push(walker.currentNode as Text);
        const full = el.textContent ?? '';
        const wantStart = full.indexOf('const a');
        const wantEnd = full.indexOf('2;') + 2;
        let offset = 0;
        let startNode: Text = nodes[0]!;
        let startOff = 0;
        let endNode: Text = nodes[nodes.length - 1]!;
        let endOff = 0;
        for (const n of nodes) {
          const len = n.nodeValue?.length ?? 0;
          if (wantStart >= offset && wantStart <= offset + len) {
            startNode = n;
            startOff = wantStart - offset;
          }
          if (wantEnd >= offset && wantEnd <= offset + len) {
            endNode = n;
            endOff = wantEnd - offset;
          }
          offset += len;
        }
        const range = document.createRange();
        range.setStart(startNode, startOff);
        range.setEnd(endNode, endOff);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      });
      await page.waitForTimeout(80);

      await page.keyboard.press('Tab');
      await expect(code).toContainText('    const a = 1;\n    const b = 2;');

      // Selection stays intact across both lines, so a second Tab indents again!
      await page.keyboard.press('Tab');
      await expect(code).toContainText('      const a = 1;\n      const b = 2;');

      // Shift+Tab twice brings both lines back to their original 2-space indent while keeping ProseMirror focused.
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Shift+Tab');
      await expect(code).toContainText('  const a = 1;\n  const b = 2;');
      const focusedInEditor = await page.evaluate(() => Boolean(document.activeElement?.classList.contains('ProseMirror')));
      expect(focusedInEditor).toBe(true);
    } finally {
      await app.close();
    }
  });
});
