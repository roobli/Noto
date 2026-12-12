/**
 * The drawn guide and live key moving end to end in the packaged app:
 * - On wide windows, the hand-drawn stage occupies its own side column beside
 *   the scrolling list and never overlaps any row while scrolling.
 * - On narrow windows, the stage moves cleanly inline inside the selected row.
 * - Rebinding a shortcut inside the guide updates the menu accelerator,
 *   Settings → Shortcuts, the editor itself, and the guide's live practice table.
 * - Clicking "See it drawn" in Settings → Shortcuts jumps straight into the
 *   guide at that command's entry.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, _electron as electron } from '@playwright/test';
import { packagedExecutable, placeCaret } from './packaged-app';

const resultRoot = path.join(process.cwd(), 'test-results', 'guide-rebind');

test('rebinds a table shortcut from the guide, drives menu/editor/settings/practice, and never overlaps rows on scroll', async () => {
  const workspace = path.join(resultRoot, 'flow');
  await rm(workspace, { recursive: true, force: true });
  await mkdir(path.join(workspace, 'user-data'), { recursive: true });
  const file = path.join(workspace, 'note.md');
  await writeFile(file, '# Tables\n\n| h1 | h2 |\n| --- | --- |\n| a1 | a2 |\n| b1 | b2 |\n', 'utf8');

  const app = await electron.launch({
    executablePath: packagedExecutable(),
    args: [`--user-data-dir=${path.join(workspace, 'user-data')}`, `--open=${file}`],
  });
  const mac = process.platform === 'darwin';
  const mod = mac ? 'Meta' : 'Control';
  const menuChord = (id: string) => app.evaluate(({ Menu }, itemId) =>
    Menu.getApplicationMenu()?.getMenuItemById(itemId)?.accelerator ?? null, id);

  try {
    const page = await app.firstWindow();
    await page.waitForSelector('[data-testid="noto-editor"]', { state: 'visible', timeout: 30_000 });
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.getByTestId('guide-toggle').click();
    const panel = page.getByTestId('shortcuts-panel');
    await expect(panel).toBeVisible();
    // Exactly one GuideStage is mounted at any width (no hidden duplicate SVG pattern ids).
    await expect(panel.getByTestId('guide-stage')).toHaveCount(1);
    const sideStage = panel.locator('.guide-side-stage [data-testid="guide-stage"]');
    await expect(sideStage).toBeVisible();

    // Typing a query and pressing Escape clears the query first instead of closing the guide.
    const search = panel.getByTestId('shortcuts-search');
    await search.fill('delete row');
    await page.keyboard.press('Escape');
    await expect(panel).toBeVisible();
    await expect(search).toHaveValue('');

    // Scroll the list down and confirm the side stage never overlaps any row.
    const overlap = await page.evaluate(() => {
      const body = document.querySelector('.shortcuts-body')!;
      body.scrollTop = 360;
      const stageRect = document.querySelector('.guide-side-stage')!.getBoundingClientRect();
      const bodyRect = body.getBoundingClientRect();
      return {
        bodyRight: Math.round(bodyRect.right),
        stageLeft: Math.round(stageRect.left),
        overlaps: bodyRect.right > stageRect.left + 1,
      };
    });
    expect(overlap.overlaps).toBe(false);

    // Rebind Delete Row right from the guide's row chip.
    const deleteRowChip = panel.locator('[data-testid="guide-key-chip"][data-command="table-row-delete"]').first();
    await deleteRowChip.click();
    const binder = page.getByTestId('key-binder');
    await expect(binder).toBeVisible();
    await binder.getByTestId('key-binder-record').click();
    // Pick a free chord valid on all three OSes.
    const newPress = mac ? 'Control+Meta+Backspace' : 'Control+Alt+Backspace';
    const expectedAccel = mac ? 'CmdOrCtrl+Ctrl+Backspace' : 'CmdOrCtrl+Alt+Backspace';
    await page.keyboard.press(newPress);
    await expect(binder.getByTestId('key-binder-message')).toContainText('Done:');
    await page.keyboard.press('Escape');
    await expect(binder).toHaveCount(0);

    // The menu's real accelerator updated immediately.
    await expect.poll(() => menuChord('table-row-delete')).toBe(expectedAccel);

    // Practice table inside the guide answers to the moved key and ignores the old key.
    await sideStage.getByTestId('guide-try-table').click();
    await expect(sideStage.locator('.guide-sketch-svg')).toBeFocused();
    const rowsBefore = await sideStage.locator('.guide-table-row').count();
    await page.keyboard.press(`${mod}+Shift+Backspace`);
    await expect(sideStage.locator('.guide-table-row')).toHaveCount(rowsBefore);
    await page.keyboard.press(newPress);
    await expect(sideStage.locator('.guide-table-row')).toHaveCount(rowsBefore - 1);
    await page.keyboard.press('Escape');

    // Jump into Settings → Shortcuts and confirm the same moved key shows up there,
    // then jump back via "See it drawn".
    await panel.getByRole('button', { name: 'All shortcuts' }).click();
    await expect(panel).toHaveCount(0);
    const deleteSettingRow = page.locator('[data-testid="shortcut-row"][data-command="table-row-delete"]');
    await expect(deleteSettingRow).toBeVisible();
    await expect(deleteSettingRow).toContainText('was ');
    await deleteSettingRow.getByRole('button', { name: 'See it drawn' }).click();
    await expect(panel).toBeVisible();
    await expect(sideStage.locator('.guide-stage-title')).toHaveText('Delete Row');

    // Narrow viewport: side stage unmounts and exactly one inline stage opens inside the selected row.
    await page.setViewportSize({ width: 680, height: 820 });
    await expect(panel.locator('.guide-side-stage')).toHaveCount(0);
    await expect(panel.getByTestId('guide-stage')).toHaveCount(1);
    await expect(panel.locator('.guide-inline-stage [data-testid="guide-stage"]')).toBeVisible();

    // Close the guide and verify the real editor also obeys the moved key.
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await page.setViewportSize({ width: 1280, height: 800 });
    await placeCaret(page, page.locator('.ProseMirror table td', { hasText: 'a1' }));
    await expect(page.locator('.ProseMirror table tr')).toHaveCount(3);
    await page.keyboard.press(newPress);
    await expect(page.locator('.ProseMirror table tr')).toHaveCount(2);
  } finally {
    await app.close();
  }
});
