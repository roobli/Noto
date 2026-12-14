/**
 * About Noto, What's New, and the answers an update check gives, in the
 * packaged app. The updater's word is sent from main as the real updater
 * sends it, so no test waits on GitHub.
 */

import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { packagedExecutable } from './packaged-app';

const resultRoot = path.join(process.cwd(), 'test-results', 'about');

async function launch(name: string): Promise<{ app: ElectronApplication; page: Page; userData: string }> {
  const workspace = path.join(resultRoot, name);
  await rm(workspace, { recursive: true, force: true });
  const userData = path.join(workspace, 'user-data');
  await mkdir(userData, { recursive: true });
  const app = await electron.launch({ executablePath: packagedExecutable(), args: [`--user-data-dir=${userData}`] });
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1180, height: 780 });
  await page.waitForSelector('[data-testid="empty-state"]', { timeout: 30_000 });
  return { app, page, userData };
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

async function updaterSays(app: ElectronApplication, phase: string, extra: Record<string, unknown> = {}): Promise<void> {
  await app.evaluate(({ BrowserWindow }, value) => {
    BrowserWindow.getAllWindows()[0]!.webContents.send('noto:v1:updates:changed', value);
  }, {
    version: 1, phase, currentVersion: '0.1.2', channel: 'stable', availableVersion: null, releaseUrl: null, problem: '',
    canAutoInstall: false, packaged: true, checkedAt: new Date().toISOString(), reason: 'launch', ...extra,
  });
}

test.describe('About Noto', () => {
  test('says which build this is, copies its version info, and shows the license and the components', async () => {
    const { app, page } = await launch('sheet');
    try {
      const version = JSON.parse(await readFile(path.join(process.cwd(), 'package.json'), 'utf8')).version as string;
      await invokeMenu(app, 'about');
      await expect(page.getByTestId('about-version')).toHaveText(`Version ${version}`);
      await expect(page.getByTestId('about-build')).toContainText(/Stable|Testing|Local build/);
      await page.bringToFront();
      await page.getByTestId('about-copy').click();
      await expect(page.getByTestId('about-copied')).toContainText(`Noto ${version}`);
      await expect(page.getByTestId('about-copy')).toHaveText('Copied');
      const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
      expect(copied.startsWith(`Noto ${version} · `)).toBe(true);
      expect(copied).toContain('Electron ');

      await page.getByTestId('about-license-open').click();
      await expect(page.getByTestId('about-license')).toContainText('GNU AFFERO GENERAL PUBLIC LICENSE');
      await page.getByTestId('about-back').click();
      await page.getByTestId('about-components-open').click();
      await expect(page.getByTestId('about-inventory').locator('li').first()).toBeVisible();
      await page.getByTestId('about-components-search').fill('react-dom');
      await expect(page.getByTestId('about-inventory')).toContainText('react-dom');
      // Escape steps back to About, and again closes it.
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('about-version')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('about')).toHaveCount(0);
    } finally {
      await app.close();
    }
  });

  test("What's New lists the guide's new entries, and Show Me opens the guide at one", async () => {
    const { app, page } = await launch('news');
    try {
      await invokeMenu(app, 'whats-new');
      const first = page.getByTestId('news-release').first();
      await expect(first).toHaveAttribute('open', '');
      // The newest release says something at once: its new features, or its fixes when it has none.
      await expect(first.locator('.news-entry, .news-more[open] li').first()).toBeVisible();
      const release = page.locator('[data-testid="news-release"][data-version="0.2.0"]');
      if ((await release.getAttribute('open')) === null) await release.locator('summary').first().click();
      await expect(release.locator('[data-entry-id="about-noto"]')).toBeVisible();
      await release.locator('[data-entry-id="about-noto"] .news-show').click();
      await expect(page.getByTestId('whats-new')).toHaveCount(0);
      await expect(page.locator('[data-entry-id="about-noto"]').first()).toBeVisible();
    } finally {
      await app.close();
    }
  });
});

test.describe('update checks answer in the window', () => {
  test('a build found by a launch check gets a card once, and a chip that stays', async () => {
    const { app, page } = await launch('found');
    try {
      const found = { availableVersion: '9.9.9', releaseUrl: 'https://github.com/roobli/Noto/releases/tag/v9.9.9' };
      await updaterSays(app, 'available', found);
      await expect(page.getByTestId('update-card')).toContainText('Noto 9.9.9 is out');
      await expect(page.getByTestId('update-chip')).toHaveText('9.9.9');
      await page.getByTestId('update-card-later').click();
      await expect(page.getByTestId('update-card')).toHaveCount(0);
      // The next day's check finds the same build: the chip says it, the card does not again.
      await updaterSays(app, 'available', { ...found, checkedAt: new Date(Date.now() + 60_000).toISOString(), reason: 'daily' });
      await page.waitForTimeout(300);
      await expect(page.getByTestId('update-card')).toHaveCount(0);
      await page.getByTestId('update-chip').click();
      await expect(page.getByTestId('update-card')).toContainText('9.9.9');
    } finally {
      await app.close();
    }
  });

  test('Check for Updates always answers, even when there is nothing new', async () => {
    const { app, page } = await launch('latest');
    try {
      await updaterSays(app, 'checking', { reason: 'manual', checkedAt: null });
      await expect(page.getByTestId('update-card')).toHaveAttribute('data-phase', 'checking');
      await updaterSays(app, 'up-to-date', { reason: 'manual' });
      await expect(page.getByTestId('update-card')).toContainText('You have the latest');
      // It goes by itself.
      await expect(page.getByTestId('update-card')).toHaveCount(0, { timeout: 8_000 });
      // A launch check that finds nothing says nothing.
      await updaterSays(app, 'up-to-date', { reason: 'launch', checkedAt: new Date(Date.now() + 1000).toISOString() });
      await page.waitForTimeout(300);
      await expect(page.getByTestId('update-card')).toHaveCount(0);
    } finally {
      await app.close();
    }
  });

  test('the app icon is chosen in Settings and remembered', async () => {
    const { app, page, userData } = await launch('icon');
    try {
      await invokeMenu(app, 'settings');
      await page.getByTestId('app-icon-teal-sun').click();
      await page.getByTestId('app-icon-tile-dark').click();
      await expect(page.getByTestId('app-icon-teal-sun')).toHaveAttribute('aria-checked', 'true');
      await expect.poll(async () => JSON.parse(await readFile(path.join(userData, 'settings.json'), 'utf8')))
        .toMatchObject({ appIcon: 'teal-sun', appIconTile: 'dark' });
      // The drawing the Dock takes ships inside the app, for every colourway and tile.
      const resources = await app.evaluate(() => process.resourcesPath);
      for (const way of ['ink-ember', 'indigo-coral', 'teal-sun', 'gradient']) {
        for (const tile of ['light', 'dark']) {
          await expect(stat(path.join(resources, 'resources', 'icon', 'ways', `${way}-${tile}.png`))).resolves.toBeTruthy();
        }
      }
    } finally {
      await app.close();
    }
  });
});
