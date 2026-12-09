import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { packagedExecutable, placeCaret, placeCaretAtStart } from './packaged-app';

const resultRoot = path.join(process.cwd(), 'test-results', 'tables');

const NOTE = [
  '# Tables',
  '',
  '| 字段 | 值 |',
  '| --- | --- |',
  '| a | 1 |',
  '',
  'After.',
  '',
].join('\n');

async function launch(name: string, note = NOTE): Promise<{ app: ElectronApplication; page: Page; file: string }> {
  const workspace = path.join(resultRoot, name);
  await rm(workspace, { recursive: true, force: true });
  await mkdir(path.join(workspace, 'user-data'), { recursive: true });
  const file = path.join(workspace, 'note.md');
  await writeFile(file, note, 'utf8');
  const app = await electron.launch({
    executablePath: packagedExecutable(),
    args: [`--user-data-dir=${path.join(workspace, 'user-data')}`, `--open=${file}`],
  });
  const page = await app.firstWindow();
  await page.waitForSelector('[data-testid="noto-editor"]', { state: 'visible', timeout: 30_000 });
  await page.setViewportSize({ width: 1100, height: 800 });
  return { app, page, file };
}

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
    const menu = Menu.getApplicationMenu();
    const target = menu ? find(menu.items) : null;
    if (!target) throw new Error(`No menu item with id ${itemId}`);
    target.click();
  }, id);
}

test.describe('editing a table', () => {
  test('grows a row when Tab runs out of cells', async () => {
    const { app, page, file } = await launch('tab');
    try {
      // A header row and one body row. There is no thead: every row is a
      // table_row, and the header's cells are th.
      await expect(page.locator('.ProseMirror table tr')).toHaveCount(2);
      await placeCaret(page, page.locator('.ProseMirror table td').last());
      await page.keyboard.press('Tab');
      await expect(page.locator('.ProseMirror table tr')).toHaveCount(3);

      // The caret went into the row it made, so typing fills it.
      await page.keyboard.type('b');
      await page.getByTestId('save-button').click();
      // The serializer pads a cell out to its column's width, so the row is
      // matched rather than compared to an exact string.
      await expect.poll(async () => readFile(file, 'utf8')).toMatch(/\| b\s+\|/);
    } finally {
      await app.close();
    }
  });

  test('adds and deletes rows and columns from the menu', async () => {
    const { app, page, file } = await launch('menu');
    try {
      await placeCaret(page, page.locator('.ProseMirror table td').first());
      await invokeMenu(app, 'table-column-after');
      await expect(page.locator('.ProseMirror table th')).toHaveCount(3);
      // Add Row Below takes the caret into the row it made, as Typora's does.
      await invokeMenu(app, 'table-row-below');
      await expect(page.locator('.ProseMirror table tr')).toHaveCount(3);
      await page.keyboard.type('new');
      await expect(page.locator('.ProseMirror table tr').nth(2).locator('td').first()).toHaveText('new');
      // Delete Row on the first body row lands at the start of the row that took
      // its place. Within one table the arrows move the caret; a click there can
      // still be settling when the menu acts.
      await page.keyboard.press('ArrowUp');
      await invokeMenu(app, 'table-row-delete');
      await expect(page.locator('.ProseMirror table tr')).toHaveCount(2);
      await page.keyboard.type('^');
      await expect(page.locator('.ProseMirror table tr').nth(1).locator('td').first()).toHaveText('^new');
      // Into the column added above before it is deleted: up to the header, then across.
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('Tab');
      await invokeMenu(app, 'table-column-delete');
      await expect(page.locator('.ProseMirror table th')).toHaveCount(2);

      await page.getByTestId('save-button').click();
      await expect.poll(() => readFile(file, 'utf8')).toContain('| ^new |');
      const saved = await readFile(file, 'utf8');
      expect(saved).toContain('| 字段 | 值 |');
      expect(saved).toContain('After.');
    } finally {
      await app.close();
    }
  });

  test('takes Typora\'s keys: Enter down and out, Command-Enter a row, Delete Row, Backspace up', async () => {
    const grid = '| h1 | h2 |\n| --- | --- |\n| a1 | a2 |\n| b1 | b2 |\n\nAfter\n';
    const { app, page, file } = await launch('typora-keys', grid);
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    const save = () => page.getByTestId('save-button').click();
    const saved = () => readFile(file, 'utf8');
    try {
      // Enter goes down the column with the cell's words selected: typing replaces them.
      await placeCaret(page, page.locator('.ProseMirror th', { hasText: 'h2' }));
      await page.keyboard.press('Enter');
      await page.keyboard.type('X');
      await expect(page.locator('.ProseMirror tr').nth(1).locator('td').nth(1)).toHaveText('X');
      // From the last row, Enter leaves the table for the line after it, and adds no row.
      // Within one table the arrows move the caret; a click there can still be settling.
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await page.keyboard.type('Z');
      await expect(page.locator('.ProseMirror tr')).toHaveCount(3);
      await save();
      await expect.poll(saved).toBe('| h1 | h2 |\n| --- | --- |\n| a1 | X |\n| b1 | b2 |\n\nZAfter\n');

      // Command-Enter: an empty row under the caret's, with the caret in its first cell.
      await placeCaret(page, page.locator('.ProseMirror td', { hasText: 'a1' }));
      await page.keyboard.press(`${mod}+Enter`);
      await page.keyboard.type('new');
      await expect(page.locator('.ProseMirror tr').nth(2).locator('td').first()).toHaveText('new');

      // Delete Row lands at the start of the row that took the deleted one's place.
      await page.keyboard.press(`${mod}+Shift+Backspace`);
      await page.keyboard.type('^');
      await expect(page.locator('.ProseMirror tr')).toHaveCount(3);
      await expect(page.locator('.ProseMirror tr').nth(2).locator('td').first()).toHaveText('^b1');

      // Backspace at the start of the line after the table joins it to the last cell.
      await placeCaretAtStart(page, page.locator('.ProseMirror > p', { hasText: 'ZAfter' }));
      await page.keyboard.press('Backspace');
      await expect(page.locator('.ProseMirror table')).toHaveCount(1);
      await expect(page.locator('.ProseMirror tr').last().locator('td').last()).toHaveText('b2ZAfter');
      await save();
      await expect.poll(saved).toBe('| h1 | h2 |\n| --- | --- |\n| a1 | X |\n| ^b1 | b2ZAfter |\n');
    } finally {
      await app.close();
    }
  });

  test('keeps a wiki link with a label in its cell, and writes it escaped once edited', async () => {
    const note = '| 编号 | 做法 |\n| --- | --- |\n| M-6 | 结合 [[target|12-07 排查]]：透传 |\n';
    const { app, page, file } = await launch('wiki-pipe', note);
    try {
      await expect(page.locator('.ProseMirror tr').nth(1).locator('td')).toHaveCount(2);
      await expect(page.locator('.ProseMirror tr').nth(1).locator('td').nth(1)).toContainText('12-07 排查');
      await placeCaret(page, page.locator('.ProseMirror td', { hasText: 'M-6' }));
      await page.keyboard.type('!');
      await page.getByTestId('save-button').click();
      await expect.poll(() => readFile(file, 'utf8')).toContain('| M-6! | 结合 [[target\\|12-07 排查]]：透传 |');
    } finally {
      await app.close();
    }
  });

  test('makes a table where the caret is', async () => {
    const { app, page } = await launch('insert');
    try {
      await placeCaret(page, page.locator('.ProseMirror > p').last());
      // Typora asks the size first; the dialog's defaults are two by three.
      await invokeMenu(app, 'table-insert');
      await expect(page.getByTestId('table-dialog')).toBeVisible();
      await page.getByTestId('table-insert').click();
      await expect(page.locator('.ProseMirror table')).toHaveCount(2);
      await expect(page.locator('.ProseMirror table').last().locator('th')).toHaveCount(3);
      await expect(page.locator('.ProseMirror table').last().locator('tr')).toHaveCount(3);
    } finally {
      await app.close();
    }
  });
});
