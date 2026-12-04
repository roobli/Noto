/**
 * Selecting inside a bold run or a code span whose delimiters are showing, in
 * the packaged app, with the mouse.
 *
 * With the caret in `**qwertyuiop**` its `**` are drawn. A drag from there
 * used to hide them on its first move: the words slid two characters under the
 * pointer, so a selection of `rty` came out `rtyui`, and a drag leftward
 * flipped and collapsed to nothing. A press just past the closing `**`, or on
 * it, selected nothing at all. Typora keeps what it shows while the button is
 * held and shows the span each end of the selection is in; so does Noto now.
 * Every expectation here is what Typora selects for the same gesture.
 */

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { packagedExecutable } from './packaged-app';

const resultRoot = path.join(process.cwd(), 'test-results', 'mark-select');
// "Plain words " is 12 characters: q at 12 to p at 21, the bold run ends at 22, " more" runs 22 to 27.
// "Code words " is 11: q at 11 to p at 20, the code span ends at 21, " more" runs 21 to 26.
const NOTE = '# Selection\n\nPlain words **qwertyuiop** more plain words here.\n\nCode words `qwertyuiop` more plain words here.\n';

async function launch(name: string): Promise<{ app: ElectronApplication; page: Page; file: string }> {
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
  await page.setViewportSize({ width: 1200, height: 700 });
  return { app, page, file };
}

/** The left edge of character `index` of a paragraph's own text (drawn delimiters skipped), on its line. */
async function before(page: Page, paragraph: number, index: number): Promise<{ x: number; y: number }> {
  return page.evaluate(({ paragraph, index }) => {
    const p = document.querySelectorAll('.canvas-slot:not([hidden]) .ProseMirror > p')[paragraph]!;
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => (node.parentElement?.closest('.noto-syntax') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    let seen = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const length = node.nodeValue!.length;
      if (index < seen + length) {
        const range = document.createRange();
        range.setStart(node, index - seen);
        range.setEnd(node, index - seen + 1);
        const box = range.getBoundingClientRect();
        return { x: box.left, y: box.top + box.height / 2 };
      }
      seen += length;
    }
    throw new Error(`no character ${index}`);
  }, { paragraph, index });
}

const delimiters = (page: Page) => page.locator('.canvas-slot:not([hidden]) .ProseMirror .noto-syntax');
const selected = (page: Page) => page.evaluate(() => window.getSelection()?.toString() ?? '');

/** Press at `from`, move there in steps (reading the page as it goes), and let go at `to`. */
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<number[]> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  const counts: number[] = [];
  for (let step = 1; step <= 10; step += 1) {
    await page.mouse.move(from.x + ((to.x - from.x) * step) / 10, from.y);
    counts.push(await delimiters(page).count());
  }
  await page.mouse.up();
  return counts;
}

async function caretAt(page: Page, paragraph: number, index: number): Promise<void> {
  const at = await before(page, paragraph, index);
  await page.mouse.click(at.x, at.y);
  // Long enough that the next press is a press of its own, not a second click.
  await page.waitForTimeout(600);
}

test.describe('selecting where delimiters are showing', () => {
  test('selects what Typora selects, and nothing moves under the pointer while dragging', async () => {
    const { app, page } = await launch('drag');
    try {
      const cases = [
        { name: 'part of the bold run, rightward', para: 0, caret: 19, from: 15, to: 18, want: 'rty', shown: 2 },
        { name: 'part of the bold run, leftward', para: 0, caret: 19, from: 18, to: 15, want: 'rty', shown: 2 },
        { name: 'out of the bold run', para: 0, caret: 19, from: 19, to: 27, want: 'iop more', shown: 2 },
        { name: 'from just past the closing ** back in', para: 0, caret: 22, from: 22, to: 15, want: 'rtyuiop', shown: 2 },
        { name: 'part of the code span', para: 1, caret: 18, from: 14, to: 17, want: 'rty', shown: 2 },
        { name: 'out of the code span', para: 1, caret: 18, from: 18, to: 26, want: 'iop more', shown: 2 },
        // From plain text into the bold run: nothing is shown under the drag; the ** come on release.
        { name: 'from plain words into the bold run', para: 0, caret: 2, from: 27, to: 14, want: 'ertyuiop more', shown: 0 },
      ];
      for (const one of cases) {
        await caretAt(page, one.para, one.caret);
        const from = await before(page, one.para, one.from);
        const to = await before(page, one.para, one.to);
        const counts = await drag(page, from, to);
        expect(counts, one.name).toEqual(Array<number>(10).fill(one.shown));
        expect(await selected(page), one.name).toBe(one.want);
        await page.waitForTimeout(600);
      }
      // Released with an end in the bold run: its ** show now, over the selection, with no gap.
      await expect(delimiters(page)).toHaveCount(2);
      await expect(delimiters(page).last()).toHaveClass(/is-selected/);
    } finally {
      await app.close();
    }
  });

  test('takes a press on a drawn delimiter: a drag from it selects, and its half says the side', async () => {
    const { app, page, file } = await launch('press');
    try {
      const closing = async () => {
        await caretAt(page, 0, 22);
        const box = (await page.locator('.canvas-slot:not([hidden]) .noto-syntax[data-edge="close"]').boundingBox())!;
        return { left: box.x + 2, right: box.x + box.width - 2, y: box.y + box.height / 2 };
      };

      // Pressed on the closing ** and dragged back into the run.
      let star = await closing();
      await drag(page, { x: star.right, y: star.y }, await before(page, 0, 15));
      expect(await selected(page)).toBe('rtyuiop');
      await page.waitForTimeout(600);

      // Two clicks on its left half select the word inside it; three select the paragraph.
      star = await closing();
      await page.mouse.click(star.left, star.y, { clickCount: 2 });
      expect(await selected(page)).toBe('qwertyuiop');
      await page.waitForTimeout(600);
      star = await closing();
      await page.mouse.click(star.right, star.y, { clickCount: 3 });
      expect(await selected(page)).toContain('Plain words qwertyuiop more plain words here.');
      await page.waitForTimeout(600);

      // Its left half is inside the run: what is typed there is bold.
      star = await closing();
      await page.mouse.click(star.left, star.y);
      await page.keyboard.type('A');
      // Its right half is outside: what is typed there is plain.
      await page.waitForTimeout(600);
      star = await closing();
      await page.mouse.click(star.right, star.y);
      await page.keyboard.type('B');
      await app.evaluate(({ Menu }) => {
        const find = (items: Electron.MenuItem[]): Electron.MenuItem | null => {
          for (const item of items) {
            if (item.id === 'save') return item;
            const nested = item.submenu ? find(item.submenu.items) : null;
            if (nested) return nested;
          }
          return null;
        };
        find(Menu.getApplicationMenu()!.items)!.click();
      });
      await expect.poll(() => readFile(file, 'utf8')).toContain('**qwertyuiopA**B more');
    } finally {
      await app.close();
    }
  });
});
