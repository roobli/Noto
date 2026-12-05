/**
 * The pictures inside the installers, from `resources/icon/noto.svg` and the
 * light theme's paper, ink and accent (`src/renderer/styles/_tokens.scss`).
 *
 * - `dmg-background.png` and `dmg-background@2x.png`: the macOS disk image
 *   window, 540 by 380, with an arrow from where Noto sits to where the
 *   Applications folder sits (`electron-builder.yml`, `dmg.contents`).
 * - `windows-sidebar.bmp`: the band down the left of the Windows wizard's
 *   Welcome and Finish pages. NSIS draws it at 164 by 314 points; it is
 *   rendered at twice that, so a 150% or 200% display scales it down rather
 *   than blowing it up.
 *
 * Run with Electron (`pnpm installer-art`), which draws as Chromium does;
 * ImageMagick's `magick` writes the 24-bit BMP NSIS reads. The files are
 * committed, so a build needs none of this.
 */

const { app, BrowserWindow } = require('electron');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'resources', 'installer');
const icon = `data:image/svg+xml;base64,${fs.readFileSync(path.join(root, 'resources', 'icon', 'noto.svg')).toString('base64')}`;

const PAPER = '#FAF9F6';
const ACCENT = '#A85D3B';
const LINE = '#C9C3BB';

/* Where the disk image puts the two icons, in points; kept with dmg.contents. */
const DMG = { width: 540, height: 380, app: 150, link: 390, row: 190, icon: 96 };

function dmgPage() {
  const from = DMG.app + DMG.icon / 2 + 26;
  const to = DMG.link - DMG.icon / 2 - 26;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${DMG.width}" height="${DMG.height}" viewBox="0 0 ${DMG.width} ${DMG.height}">
    <rect width="100%" height="100%" fill="${PAPER}"/>
    <path d="M ${from} ${DMG.row} H ${to}" stroke="${ACCENT}" stroke-width="2" stroke-linecap="round" fill="none"/>
    <path d="M ${to - 9} ${DMG.row - 7} L ${to} ${DMG.row} L ${to - 9} ${DMG.row + 7}" stroke="${ACCENT}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
  </svg>`;
}

function sidebarPage() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="164" height="314" viewBox="0 0 164 314">
    <rect width="100%" height="100%" fill="${PAPER}"/>
    <rect x="163" y="0" width="1" height="314" fill="${LINE}"/>
    <image href="${icon}" x="42" y="56" width="80" height="80"/>
    <rect x="70" y="160" width="24" height="2" rx="1" fill="${ACCENT}"/>
  </svg>`;
}

async function render(window, svg, width, height, scale) {
  window.setContentSize(width * scale, height * scale);
  const html = `<html><body style="margin:0;background:${PAPER}"><img src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}" width="${width * scale}" height="${height * scale}" style="display:block"></body></html>`;
  await window.loadURL(`data:text/html;base64,${Buffer.from(html).toString('base64')}`);
  await new Promise((resolve) => setTimeout(resolve, 200));
  const image = await window.webContents.capturePage({ x: 0, y: 0, width: width * scale, height: height * scale });
  return image.resize({ width: width * scale, height: height * scale, quality: 'best' }).toPNG();
}

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, frame: false, useContentSize: true, webPreferences: { offscreen: true, zoomFactor: 1 } });
  window.webContents.setZoomFactor(1);
  fs.mkdirSync(out, { recursive: true });

  fs.writeFileSync(path.join(out, 'dmg-background.png'), await render(window, dmgPage(), DMG.width, DMG.height, 1));
  fs.writeFileSync(path.join(out, 'dmg-background@2x.png'), await render(window, dmgPage(), DMG.width, DMG.height, 2));

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'noto-installer-art-'));
  const sidebar = path.join(work, 'sidebar.png');
  fs.writeFileSync(sidebar, await render(window, sidebarPage(), 164, 314, 2));
  execFileSync('magick', [sidebar, '-background', PAPER, '-flatten', '-type', 'TrueColor', `BMP3:${path.join(out, 'windows-sidebar.bmp')}`]);
  fs.rmSync(work, { recursive: true, force: true });

  console.log('installer art written to', out);
  app.quit();
});
