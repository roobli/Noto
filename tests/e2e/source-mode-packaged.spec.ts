import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, _electron as electron, type ElectronApplication } from '@playwright/test';
import { packagedExecutable } from './packaged-app';

const NOTE = '# Title\n\nFirst   paragraph  with odd   spacing kept.\n\n- one\n- two\n\nLast words.\n';

async function invokeMenu(app: ElectronApplication, id: string): Promise<void> {
  await app.evaluate(({ Menu }, wanted) => {
    const find = (items: Electron.MenuItem[]): Electron.MenuItem | null => {
      for (const item of items) {
        if (item.id === wanted) return item;
        const nested = item.submenu ? find(item.submenu.items) : null;
        if (nested) return nested;
      }
      return null;
    };
    const target = find(Menu.getApplicationMenu()!.items);
    if (!target) throw new Error(`no menu item ${wanted}`);
    target.click();
  }, id);
}

test('Source Code Mode shows the note as text, takes edits, and hands the caret back', async () => {
  const workspace = path.join(process.cwd(), 'test-results', 'source-mode');
  await rm(workspace, { recursive: true, force: true });
  await mkdir(path.join(workspace, 'user-data'), { recursive: true });
  const vault = path.join(workspace, 'vault');
  await mkdir(vault, { recursive: true });
  const file = path.join(vault, 'note.md');
  await writeFile(file, NOTE, 'utf8');
  const app = await electron.launch({
    executablePath: packagedExecutable(),
    args: [`--user-data-dir=${path.join(workspace, 'user-data')}`, vault],
  });
  try {
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForSelector('[data-testid="file-tree"]', { state: 'visible', timeout: 30_000 });
    await page.getByTestId('tree-file').first().click();
    const rendered = page.locator('.canvas-slot:not([hidden]) .ProseMirror');
    await rendered.waitFor({ state: 'visible' });

    // From the last paragraph into the text: the caret arrives at that block.
    await rendered.locator('p').filter({ hasText: 'Last words.' }).click();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End');
    await expect(rendered.locator('.noto-active-block')).toHaveText('Last words.');
    await invokeMenu(app, 'source-code-mode');
    const input = page.getByTestId('source-input');
    await expect(input).toBeVisible();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(NOTE);
    await expect(rendered).toBeHidden();
    // The text keeps the column the document had, whatever it was set to.
    const columnOf = (selector: string) => page.locator(selector).evaluate(
      (node) => Math.round(node.getBoundingClientRect().width),
    );
    const wide = await columnOf('.noto-source');
    // The caret is on the same character, not just in the same block.
    expect(await input.evaluate((node) => (node as HTMLTextAreaElement).selectionStart)).toBe(NOTE.indexOf('Last words.') + 'Last words.'.length);
    // The marks are coloured underneath.
    await expect(page.locator('.noto-source-highlight .token.title').first()).toContainText('# Title');

    // An edit to one line, then back: only that block is rendered anew, and
    // the caret's block is the one in front.
    await input.evaluate((node) => {
      const area = node as HTMLTextAreaElement;
      const at = area.value.indexOf('Last words.');
      area.setSelectionRange(at, at + 'Last words.'.length);
    });
    await page.keyboard.type('Final words.');
    await invokeMenu(app, 'source-code-mode');
    await expect(rendered).toBeVisible();
    await expect(rendered.locator('p').last()).toHaveText('Final words.');
    await expect(rendered.locator('.noto-active-block')).toHaveText('Final words.');
    await expect(page.getByTestId('source-input')).toHaveCount(0);

    // The rendered column and the text's are the same width, so Command-slash
    // changes what is shown and not how wide it is.
    expect(await columnOf('.canvas-slot:not([hidden]) [data-testid="noto-editor"]')).toBe(wide);

    // Saved, the untouched paragraph keeps its odd spacing byte for byte.
    await invokeMenu(app, 'save');
    await expect.poll(() => readFile(file, 'utf8')).toBe(NOTE.replace('Last words.', 'Final words.'));
  } finally {
    await app.close();
  }
});

test('a save from inside Source Code Mode writes what is on screen', async () => {
  const workspace = path.join(process.cwd(), 'test-results', 'source-mode-save');
  await rm(workspace, { recursive: true, force: true });
  await mkdir(path.join(workspace, 'user-data'), { recursive: true });
  const vault = path.join(workspace, 'vault');
  await mkdir(vault, { recursive: true });
  const file = path.join(vault, 'note.md');
  await writeFile(file, NOTE, 'utf8');
  const app = await electron.launch({
    executablePath: packagedExecutable(),
    args: [`--user-data-dir=${path.join(workspace, 'user-data')}`, vault],
  });
  try {
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForSelector('[data-testid="file-tree"]', { state: 'visible', timeout: 30_000 });
    await page.getByTestId('tree-file').first().click();
    await page.locator('.canvas-slot:not([hidden]) .ProseMirror').waitFor({ state: 'visible' });
    await invokeMenu(app, 'source-code-mode');
    const input = page.getByTestId('source-input');
    await expect(input).toBeFocused();
    await input.evaluate((node) => { const area = node as HTMLTextAreaElement; area.setSelectionRange(2, 7); });
    await page.keyboard.type('Heading');
    // Straight away, before the text has settled into the document.
    await invokeMenu(app, 'save');
    await expect.poll(() => readFile(file, 'utf8')).toBe(NOTE.replace('Title', 'Heading'));
    // Still in the text, still editable.
    await expect(input).toBeVisible();
    await expect(input).toHaveValue(NOTE.replace('Title', 'Heading'));
  } finally {
    await app.close();
  }
});

test('Undo and Redo in Source Code Mode act on the text, and leaving shows what it says', async () => {
  const workspace = path.join(process.cwd(), 'test-results', 'source-mode-undo');
  await rm(workspace, { recursive: true, force: true });
  await mkdir(path.join(workspace, 'user-data'), { recursive: true });
  const vault = path.join(workspace, 'vault');
  await mkdir(vault, { recursive: true });
  const file = path.join(vault, 'note.md');
  await writeFile(file, NOTE, 'utf8');
  const app = await electron.launch({
    executablePath: packagedExecutable(),
    args: [`--user-data-dir=${path.join(workspace, 'user-data')}`, vault],
  });
  try {
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForSelector('[data-testid="file-tree"]', { state: 'visible', timeout: 30_000 });
    await page.getByTestId('tree-file').first().click();
    const rendered = page.locator('.canvas-slot:not([hidden]) .ProseMirror');
    await rendered.waitFor({ state: 'visible' });
    await invokeMenu(app, 'source-code-mode');
    const input = page.getByTestId('source-input');
    await expect(input).toBeFocused();
    await input.evaluate((node) => { (node as HTMLTextAreaElement).setSelectionRange(2, 7); });
    await page.keyboard.type('Heading');
    // Long enough for the text to settle into the note behind it.
    await page.waitForTimeout(700);

    // Undo from the menu takes back the word typed, in one step, in the text
    // and not in the note behind it; Redo brings it back.
    await invokeMenu(app, 'undo');
    await expect(input).toHaveValue(NOTE);
    await invokeMenu(app, 'redo');
    await expect(input).toHaveValue(NOTE.replace('Title', 'Heading'));
    await page.waitForTimeout(700);

    // A save keeps the view and its caret; typed straight after, the words
    // reach the note even though the view is left before they settle.
    await invokeMenu(app, 'save');
    await expect.poll(() => readFile(file, 'utf8')).toBe(NOTE.replace('Title', 'Heading'));
    await expect(input).toBeFocused();
    await page.keyboard.type(' Two');
    await invokeMenu(app, 'source-code-mode');
    await expect(rendered.locator('h1')).toHaveText('Heading Two');
  } finally {
    await app.close();
  }
});

test('the switch keeps the caret on its character and the page where it was, both ways', async () => {
  const workspace = path.join(process.cwd(), 'test-results', 'source-mode-place');
  await rm(workspace, { recursive: true, force: true });
  await mkdir(path.join(workspace, 'user-data'), { recursive: true });
  const vault = path.join(workspace, 'vault');
  await mkdir(vault, { recursive: true });
  const paragraphs = Array.from({ length: 60 }, (_, i) => `Paragraph ${i} has **bold ${i}** and a [link](https://example.com/${i}) here.`);
  const note = `# Long note\n\n${paragraphs.slice(0, 30).join('\n\n')}\n\n- item one\n- item two\n\n${paragraphs.slice(30).join('\n\n')}\n`;
  await writeFile(path.join(vault, 'long.md'), note, 'utf8');
  const app = await electron.launch({
    executablePath: packagedExecutable(),
    args: [`--user-data-dir=${path.join(workspace, 'user-data')}`, vault],
  });
  try {
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForSelector('[data-testid="file-tree"]', { state: 'visible', timeout: 30_000 });
    await page.getByTestId('tree-file').first().click();
    const rendered = page.locator('.canvas-slot:not([hidden]) .ProseMirror');
    await rendered.waitFor({ state: 'visible' });
    const canvasTop = () => page.locator('#document-canvas').evaluate((node) => node.getBoundingClientRect().top);
    const renderedCaretTop = async () => (await page.evaluate(() => {
      const selection = window.getSelection()!;
      const range = selection.getRangeAt(0).cloneRange();
      const rects = range.getClientRects();
      return (rects[0] ?? range.getBoundingClientRect()).top;
    })) - await canvasTop();
    const sourceCharTop = async (offset: number) => (await page.evaluate((at) => {
      const pre = document.querySelector('.noto-source-highlight')!;
      const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
      let seen = 0;
      for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
        if (at < seen + node.data.length) {
          const range = document.createRange();
          range.setStart(node, at - seen);
          range.setEnd(node, at - seen + 1);
          return range.getClientRects()[0]!.top;
        }
        seen += node.data.length;
      }
      return Number.NaN;
    }, offset)) - await canvasTop();

    // Into the bold of paragraph 40, partway down the page.
    const target = rendered.locator('p').filter({ hasText: 'Paragraph 40 has' });
    await target.scrollIntoViewIfNeeded();
    await page.locator('#document-canvas').evaluate((node) => { node.scrollTop += 120; });
    await target.locator('strong').click();
    // Just after the bold's first letter, put there directly: arrow keys stop
    // once at a mark's edge, and Home does not move a caret on macOS.
    await target.locator('strong').evaluate((node) => {
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      window.getSelection()!.collapse(walker.nextNode()!, 1);
    });
    await expect.poll(() => page.evaluate(() => window.getSelection()!.anchorOffset)).toBe(1);
    await page.waitForTimeout(50);
    const before = await renderedCaretTop();
    await invokeMenu(app, 'source-code-mode');
    const input = page.getByTestId('source-input');
    await expect(input).toBeFocused();
    // Measured after the page has had time to settle: the bug this guards was
    // a later restore moving the page after the switch had placed it.
    await page.waitForTimeout(500);
    const at = await input.evaluate((node) => (node as HTMLTextAreaElement).selectionStart);
    expect(note.slice(0, at).endsWith('Paragraph 40 has **b')).toBe(true);
    expect(Math.abs(await sourceCharTop(at) - before)).toBeLessThanOrEqual(3);

    // In the text, into the link of paragraph 42, and back.
    const into = note.indexOf('Paragraph 42 has **bold 42** and a [li') + 'Paragraph 42 has **bold 42** and a [li'.length;
    await input.evaluate((node, offset) => (node as HTMLTextAreaElement).setSelectionRange(offset, offset), into);
    const there = await sourceCharTop(into);
    await invokeMenu(app, 'source-code-mode');
    await expect(rendered).toBeVisible();
    await page.waitForTimeout(500);
    const textBeforeCaret = await page.evaluate(() => {
      const range = window.getSelection()!.getRangeAt(0);
      const paragraph = (range.startContainer.parentElement as HTMLElement).closest('p')!;
      const head = document.createRange();
      head.selectNodeContents(paragraph);
      head.setEnd(range.startContainer, range.startOffset);
      return head.toString();
    });
    // With the caret in the link its brackets are shown, as in Typora; the caret is after `li` either way.
    expect(textBeforeCaret.replace(/[[\]]/g, '')).toBe('Paragraph 42 has bold 42 and a li');
    expect(Math.abs(await renderedCaretTop() - there)).toBeLessThanOrEqual(3);

    // The caret scrolled out of sight: what was at the top of the page stays there.
    await page.locator('#document-canvas').evaluate((node) => { node.scrollTop = 200; });
    const topText = await page.evaluate(() => {
      const canvas = document.getElementById('document-canvas')!.getBoundingClientRect();
      const blocks = [...document.querySelectorAll('.canvas-slot:not([hidden]) .ProseMirror > p')] as HTMLElement[];
      const first = blocks.find((block) => block.getBoundingClientRect().bottom > canvas.top + 8)!;
      return { text: first.textContent!.slice(0, 14), top: first.getBoundingClientRect().top - canvas.top };
    });
    await invokeMenu(app, 'source-code-mode');
    await expect(input).toBeFocused();
    await page.waitForTimeout(500);
    const shown = note.indexOf(topText.text);
    expect(Math.abs(await sourceCharTop(shown) - topText.top)).toBeLessThanOrEqual(30);
    await invokeMenu(app, 'source-code-mode');
  } finally {
    await app.close();
  }
});
