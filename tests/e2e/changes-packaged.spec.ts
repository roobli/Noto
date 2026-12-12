/**
 * Changes: the first page a plugin puts in the rail.
 *
 * A real repository, committed and then changed every way, and the packaged
 * app opened on it. What is pinned is the slot and the page together: the
 * bundled plugin is on by default, its toggle sits beside search with a count,
 * its page lists only the changed notes as a short tree, opens one on a click,
 * and leaves a deleted one inert; outside git it says so.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { packagedExecutable } from './packaged-app';

/** Screenshots for review, when asked for: `NOTO_CHANGES_SHOTS=/some/dir`. */
const SHOTS = process.env.NOTO_CHANGES_SHOTS ?? '';

const made: string[] = [];
test.afterAll(() => {
  for (const directory of made) rmSync(directory, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.email=noto@example.invalid', '-c', 'user.name=Noto', '-c', 'commit.gpgsign=false', ...args], {
    cwd, stdio: 'ignore',
  });
}

function write(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/**
 * A new directory, named as the file system names it. The native resolver is
 * the one the app uses: on Windows it also expands a short name such as
 * `RUNNER~1` in the temporary folder, which the JavaScript one leaves.
 */
function scratch(name: string): string {
  const directory = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), `noto-e2e-${name}-`)));
  made.push(directory);
  return directory;
}

function changedVault(): string {
  const vault = scratch('changes');
  git(vault, 'init', '-q');
  write(path.join(vault, 'kept.md'), '# Kept\n\nUnchanged since the commit.\n');
  write(path.join(vault, 'Work', 'Acme', '研发组', 'TODO', 'audit.md'), '# Audit\n\nBefore.\n');
  write(path.join(vault, 'archive', 'gone.md'), '# Gone\n');
  git(vault, 'add', '-A');
  git(vault, 'commit', '-q', '-m', 'first');
  write(path.join(vault, 'Work', 'Acme', '研发组', 'TODO', 'audit.md'), '# Audit\n\nAfter.\n');
  write(path.join(vault, 'Work', 'Acme', '研发组', 'TODO', 'es-index.md'), '# ES index names\n\nNew.\n');
  rmSync(path.join(vault, 'archive', 'gone.md'));
  return vault;
}

async function launch(folder: string, theme: 'light' | 'dark' = 'light'): Promise<{ app: ElectronApplication; page: Page }> {
  const userData = scratch('user-data');
  writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ theme }));
  const app = await electron.launch({
    executablePath: packagedExecutable(),
    args: [`--user-data-dir=${userData}`, ...(SHOTS ? ['--force-device-scale-factor=2'] : []), folder],
  });
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1100, height: 640 });
  await page.waitForSelector('[data-testid="file-tree"]', { state: 'visible', timeout: 30_000 });
  return { app, page };
}

async function capture(app: ElectronApplication, file: string): Promise<void> {
  const png = await app.evaluate(async ({ BrowserWindow }) =>
    (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
  writeFileSync(file, Buffer.from(png, 'base64'));
}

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

const toggle = (page: Page) => page.locator('[data-testid="rail-page-toggle"][data-page="dev.lr00rl.noto.changes:changes"]');

test.describe('the Changes page', () => {
  test('follows the folder the tree is focused on, and widens to the whole vault on one key', async () => {
    const vault = changedVault();
    const { app, page } = await launch(vault);
    try {
      // Focus the tree on Work, which holds two of the three changes.
      await page.locator(`[data-testid="tree-directory"][data-path="${path.join(vault, 'Work').replace(/\\/g, '\\\\')}"]`).click({ modifiers: ['Alt'] });
      await expect(page.locator('[data-testid="tree-focusbar"]')).toBeVisible();
      await toggle(page).click();
      const view = page.getByTestId('rail-plugin-view');
      await expect(view.getByTestId('changes-scope-chip')).toHaveText('Work');
      await expect(view.getByTestId('changes-scope')).toContainText('2 of 3');
      await expect(view.getByTestId('changes-file')).toHaveCount(2);
      await expect(view.getByTestId('changes-summary')).toHaveText('1 changed · 1 new');

      // The chip, or the key, widens Changes to the vault, and back.
      await view.getByTestId('changes-scope-chip').click();
      await expect(view.getByTestId('changes-scope-chip')).toHaveText('Whole vault');
      await expect(view.getByTestId('changes-file')).toHaveCount(3);
      await invokeMenu(app, 'scope-whole-vault');
      await expect(view.getByTestId('changes-scope-chip')).toHaveText('Work');
      await expect(view.getByTestId('changes-file')).toHaveCount(2);

      // Quick Open opens inside the focus, and the key widens it.
      await invokeMenu(app, 'quick-open');
      await expect(page.getByTestId('quick-scope')).toHaveText('Work');
      await expect(page.getByTestId('quick-result').filter({ hasText: 'kept' })).toHaveCount(0);
      await expect(page.getByTestId('quick-result').filter({ hasText: 'audit' })).toHaveCount(1);
      await invokeMenu(app, 'scope-whole-vault');
      await expect(page.getByTestId('quick-scope-whole')).toBeVisible();
      await expect(page.getByTestId('quick-result').filter({ hasText: 'kept' })).toHaveCount(1);
      await page.getByTestId('quick-scope-whole').click();
      await expect(page.getByTestId('quick-scope')).toHaveText('Work');
      await page.keyboard.press('Escape');

      // Collapse works inside the focus, says so, and keeps it: the tree
      // comes back to the front still focused, after all the widening above.
      await invokeMenu(app, 'tree-collapse-all');
      await expect(page.getByTestId('status-notice')).toContainText('The focus stays.');
      await expect(page.locator('[data-testid="tree-focusbar"]')).toBeVisible();
    } finally {
      await app.close();
    }
  });

  test('compares at four scopes: everything uncommitted, staged, unstaged, and each commit', async () => {
    const vault = scratch('scopes');
    git(vault, 'init', '-q');
    write(path.join(vault, 'plan.md'), '# Plan\n\nOne.\n');
    git(vault, 'add', '-A');
    git(vault, 'commit', '-q', '-m', 'first');
    write(path.join(vault, 'plan.md'), '# Plan\n\nOne.\n\nTwo.\n');
    git(vault, 'add', '-A');
    git(vault, 'commit', '-q', '-m', 'second');
    write(path.join(vault, 'plan.md'), '# Plan\n\nOne, staged.\n\nTwo.\n');
    git(vault, 'add', 'plan.md');
    write(path.join(vault, 'plan.md'), '# Plan\n\nOne, staged.\n\nTwo, not staged.\n');
    write(path.join(vault, 'fresh.md'), '# Fresh\n');
    const { app, page } = await launch(vault);
    try {
      await toggle(page).click();
      const view = page.getByTestId('rail-plugin-view');
      // The counts beside each scope, and the part-staged note half marked.
      await expect(view.getByTestId('changes-scope-all')).toContainText('2');
      await expect(view.getByTestId('changes-scope-staged')).toContainText('1');
      await expect(view.getByTestId('changes-scope-unstaged')).toContainText('2');
      const plan = view.locator('[data-testid="changes-file"]').filter({ hasText: 'plan.md' });
      await expect(plan).toHaveAttribute('data-half', 'true');
      await expect(plan.locator('.changes-stat')).toHaveText('+2−2');

      await view.getByTestId('changes-scope-staged').click();
      await expect(view.getByTestId('changes-file')).toHaveCount(1);
      await expect(plan.locator('.changes-stat')).toHaveText('+1−1');
      // The keys, with the page holding them: 3 unstaged, 4 the last commit, [ ] through history.
      await page.keyboard.press('3');
      await expect(view.getByTestId('changes-file')).toHaveCount(2);
      await page.keyboard.press('4');
      await expect(view.getByTestId('changes-commit-subject')).toHaveText('second');
      await page.keyboard.press('[');
      await expect(view.getByTestId('changes-commit-subject')).toHaveText('first');
      await expect(plan).toHaveAttribute('data-change', 'new');
      await page.keyboard.press(']');
      await expect(view.getByTestId('changes-commit-subject')).toHaveText('second');
      // Where it stands, and the commits round it, to go to by name.
      await expect(view.getByTestId('changes-commit-position')).toContainText('1 of 2');
      await view.getByTestId('changes-commit-position').click();
      await expect(view.getByTestId('changes-commit-list').getByRole('option')).toHaveCount(2);
      await view.getByTestId('changes-commit-list').getByRole('option', { name: /first/ }).click();
      await expect(view.getByTestId('changes-commit-subject')).toHaveText('first');
      await expect(view.getByTestId('changes-commit-position')).toContainText('2 of 2');
      await expect(view.getByTestId('changes-commit-list')).toHaveCount(0);
      await view.getByTestId('changes-commit-newer').click();
      await expect(view.getByTestId('changes-commit-subject')).toHaveText('second');
      await expect(view.getByTestId('changes-commit-newer')).toHaveAttribute('aria-disabled', 'true');
      // The keys stay with the page after a step, and go no further than the oldest commit.
      await page.keyboard.press('[');
      await page.keyboard.press('[');
      await page.keyboard.press('[');
      await expect(view.getByTestId('changes-commit-subject')).toHaveText('first');
      await expect(view.getByTestId('changes-commit-position')).toContainText('2 of 2');
      await page.keyboard.press(']');
      await expect(view.getByTestId('changes-commit-subject')).toHaveText('second');

      // A note's diff at the commit, and the sheet's own scope buttons.
      await plan.click();
      await expect(page.getByTestId('version-diff-detail')).toContainText('second');
      await expect(page.getByTestId('version-diff-scope-commit')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('version-diff')).toContainText('Two.');
      await page.getByTestId('version-diff-scope-staged').click();
      await expect(page.getByTestId('version-diff-detail')).toHaveText('Staged');
      await expect(page.getByTestId('version-diff')).toContainText('One, staged.');
      await expect(view.getByTestId('changes-scope-staged')).toHaveAttribute('aria-pressed', 'true');
      if (SHOTS) await capture(app, path.join(SHOTS, 'changes-scopes.png'));
    } finally {
      await app.close();
    }
  });

  test('lists only the changed notes, counts them, and opens one', async () => {
    const vault = changedVault();
    const { app, page } = await launch(vault);
    try {
      await expect(toggle(page)).toBeVisible();
      await expect(toggle(page).getByTestId('rail-page-badge')).toHaveText('3');
      await expect(toggle(page)).toHaveAttribute('aria-label', 'Changes, 3');
      await toggle(page).click();
      await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');
      const view = page.getByTestId('rail-plugin-view');
      await expect(view.getByTestId('changes-summary')).toHaveText('1 changed · 1 new · 1 deleted');
      // A chain of folders holding only the next is one row.
      await expect(view.getByTestId('changes-folder').filter({ hasText: 'Work / Acme / 研发组 / TODO' })).toBeVisible();
      await expect(view.getByTestId('changes-file')).toHaveCount(3);
      await expect(view.locator('[data-testid="changes-file"][data-change="new"]')).toContainText('es-index.md');
      if (SHOTS) await capture(app, path.join(SHOTS, 'changes-light.png'));

      // A note pressed opens, with its diff at the scope over the page.
      await view.locator('[data-testid="changes-file"][data-change="modified"]').click();
      await expect(page.locator('.titlebar')).toContainText('audit.md');
      await expect(view.locator('[data-testid="changes-file"][data-change="modified"]')).toHaveAttribute('aria-current', 'true');
      await expect(page.getByTestId('version-diff-detail')).toHaveText('Uncommitted');
      await expect(page.getByTestId('version-diff-scope-all')).toHaveAttribute('aria-pressed', 'true');
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('version-diff')).toHaveCount(0);
      // A deleted note has no file to open: its diff is shown alone.
      await view.locator('[data-testid="changes-file"][data-change="deleted"]').click();
      await expect(page.getByTestId('version-diff')).toContainText('Gone');
      await page.keyboard.press('Escape');

      // A folder folds; the tree is the page's own, not the shell's.
      await view.getByTestId('changes-folder').filter({ hasText: 'Work / Acme' }).click();
      await expect(view.getByTestId('changes-file')).toHaveCount(1);

      // Pressed again, the toggle hands the rail back to the files.
      await toggle(page).click();
      await expect(page.getByTestId('rail-plugin-view')).toHaveCount(0);
      await expect(page.getByTestId('file-tree')).toBeVisible();
    } finally {
      await app.close();
    }
  });

  test('lists the changes of a folder opened through another name for it', async () => {
    // Git names its paths from where the folder really is; the window keeps
    // the name it was given. They differ for a folder opened through a link,
    // and on Windows for any folder under a short name, as the temporary
    // folder is on the test machines. A junction needs no rights on Windows.
    const vault = changedVault();
    const link = path.join(scratch('link'), 'notes');
    symlinkSync(vault, link, process.platform === 'win32' ? 'junction' : 'dir');
    const { app, page } = await launch(link);
    try {
      await expect(toggle(page).getByTestId('rail-page-badge')).toHaveText('3');
      await toggle(page).click();
      const view = page.getByTestId('rail-plugin-view');
      await expect(view.getByTestId('changes-summary')).toHaveText('1 changed · 1 new · 1 deleted');
      await expect(view.getByTestId('changes-file')).toHaveCount(3);
      await view.locator('[data-testid="changes-file"][data-change="modified"]').click();
      await expect(page.locator('.titlebar')).toContainText('audit.md');
    } finally {
      await app.close();
    }
  });

  test('gives a row the file tree\'s own menu, and names it in the tree and comes back', async () => {
    const vault = changedVault();
    const { app, page } = await launch(vault);
    // A native menu holds the input loop and no pointer can reach it, so the
    // main process keeps each menu it would have shown, and the test picks
    // from it. The clipboard is the person's, so it is put back afterwards.
    const clipboardBefore = await app.evaluate(({ clipboard, Menu }) => {
      const shown: Electron.Menu[] = [];
      (globalThis as { shownMenus?: Electron.Menu[] }).shownMenus = shown;
      Menu.prototype.popup = function popup(this: Electron.Menu) { shown.push(this); };
      return clipboard.readText();
    });
    const menus = () => app.evaluate(() => (globalThis as { shownMenus?: Electron.Menu[] }).shownMenus!.map((menu) =>
      menu.items.filter((item) => item.type !== 'separator').map((item) => item.label)));
    const pick = (label: string) => app.evaluate((_electron, wanted) => {
      const shown = (globalThis as { shownMenus?: Electron.Menu[] }).shownMenus!;
      shown.at(-1)!.items.find((item) => item.label === wanted)!.click();
    }, label);
    const copied = () => app.evaluate(({ clipboard }) => clipboard.readText());
    try {
      await toggle(page).click();
      const view = page.getByTestId('rail-plugin-view');
      const audit = path.join(vault, 'Work', 'Acme', '研发组', 'TODO', 'audit.md');

      await view.locator('[data-testid="changes-file"][data-change="modified"]').click({ button: 'right' });
      await expect.poll(async () => (await menus()).length).toBe(1);
      const [fileMenu] = await menus();
      expect(fileMenu).toEqual(expect.arrayContaining(['Open', 'Rename…', 'Duplicate', 'Move to…', 'Copy Path']));
      await pick('Copy Path');
      await expect.poll(copied).toBe(audit);

      // A chain of folders is one row; its menu is the last folder's.
      await view.getByTestId('changes-folder').filter({ hasText: 'Work / Acme' }).click({ button: 'right' });
      await expect.poll(async () => (await menus()).length).toBe(2);
      expect((await menus())[1]).toEqual(expect.arrayContaining(['New Note Here', 'New Folder Here', 'Copy Path']));
      await pick('Copy Path');
      await expect.poll(copied).toBe(path.dirname(audit));

      // A deleted note has no file for the menu to act on.
      await view.locator('[data-testid="changes-file"][data-change="deleted"]').dispatchEvent('contextmenu');
      await page.waitForTimeout(400);
      expect(await menus()).toHaveLength(2);

      // Rename is typed on the row in the file tree, so the rail turns to the
      // files, open down to the note, and comes back to the page after.
      await view.locator('[data-testid="changes-file"][data-change="modified"]').click({ button: 'right' });
      await expect.poll(async () => (await menus()).length).toBe(3);
      await pick('Rename…');
      const field = page.getByTestId('file-tree').getByTestId('tree-name-field');
      await expect(field).toBeVisible();
      await expect(field).toHaveValue('audit.md');
      await field.press('Escape');
      await expect(page.getByTestId('rail-plugin-view')).toBeVisible();
      await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');
    } finally {
      await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), clipboardBefore).catch(() => {});
      await app.close();
    }
  });

  test('says when there is nothing to list, and when the folder is not in git', async () => {
    const clean = scratch('clean');
    git(clean, 'init', '-q');
    write(path.join(clean, 'one.md'), '# One\n');
    git(clean, 'add', '-A');
    git(clean, 'commit', '-q', '-m', 'first');
    let { app, page } = await launch(clean, 'dark');
    try {
      await expect(toggle(page)).toBeVisible();
      await expect(toggle(page).getByTestId('rail-page-badge')).toHaveCount(0);
      await toggle(page).click();
      await expect(page.getByTestId('changes-empty')).toHaveText('Nothing has changed since the last commit.');
      if (SHOTS) await capture(app, path.join(SHOTS, 'changes-empty-dark.png'));
    } finally {
      await app.close();
    }

    const plain = scratch('plain');
    write(path.join(plain, 'one.md'), '# One\n');
    ({ app, page } = await launch(plain));
    try {
      await toggle(page).click();
      await expect(page.getByTestId('changes-not-git')).toBeVisible();
    } finally {
      await app.close();
    }
  });
});
