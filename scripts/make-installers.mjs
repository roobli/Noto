/**
 * Build distributable installers for the host platform.
 *
 * A script rather than an inline environment assignment in package.json,
 * because `VAR=value command` is not valid in Windows cmd and this has to run
 * identically on all three CI runners.
 *
 * Two steps. Forge packages the app (asar, fuses, the native swipe bridge, the
 * macOS signature) and makes what it makes well: the macOS zip that the
 * update feed points at, and the Linux deb and rpm. electron-builder then
 * wraps the same packaged app in the installer each system's users expect
 * (`electron-builder.yml`):
 *
 * - macOS: a disk image per architecture, Noto beside an Applications link.
 * - Windows: a setup wizard that lets you choose the folder, and a portable
 *   zip that keeps its settings in a `data` folder beside Noto.exe.
 * - Linux: an AppImage, for distributions that take neither deb nor rpm.
 */

import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { assertPackagingRuntime } from './package-variant.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

const variant = process.argv[2] ?? 'release';
if (variant !== 'e2e' && variant !== 'release') {
  throw new Error('Expected explicit e2e or release make variant');
}

assertPackagingRuntime();
process.env.NTO_PACKAGE_VARIANT = variant;

// The Windows certificate, under the names electron-builder signs with. The
// app inside is unsigned either way until Noto has a certificate.
if (process.env.WINDOWS_CERTIFICATE_FILE && !process.env.WIN_CSC_LINK) {
  process.env.WIN_CSC_LINK = process.env.WINDOWS_CERTIFICATE_FILE;
  if (process.env.WINDOWS_CERTIFICATE_PASSWORD) process.env.WIN_CSC_KEY_PASSWORD = process.env.WINDOWS_CERTIFICATE_PASSWORD;
}

const { api } = require('@electron-forge/core');
const { Arch, Platform, build } = require('electron-builder');

const config = path.join(root, 'electron-builder.yml');
const out = path.join(root, 'out');
const artifacts = [];

/** Wrap one packaged app in `targets`; `prepackaged` is the .app on macOS, the app's folder elsewhere. */
async function wrap(platform, targets, arch, prepackaged) {
  artifacts.push(...await build({
    projectDir: root,
    config,
    prepackaged,
    publish: 'never',
    targets: platform.createTarget(targets, Arch[arch]),
  }));
}

async function forgeMake(arch) {
  for (const result of await api.make({ dir: root, interactive: false, ...(arch ? { arch } : {}) })) {
    artifacts.push(...result.artifacts);
  }
}

const PORTABLE_NOTE = [
  'Noto keeps its settings, history and plugins in this folder while it is here,',
  'so the whole Noto folder can be moved to another place or another computer.',
  'Delete this folder and Noto uses %APPDATA%\\Noto instead, as the installed Noto does.',
  '',
].join('\r\n');

if (process.platform === 'darwin') {
  // One build per architecture. An Apple silicon runner packages the Intel
  // build as well: Rosetta cannot run an arm64 app on an Intel Mac, and
  // nothing native stands in the way (the swipe bridge is universal). Forge
  // makes both first, so neither run of it can tidy away the other's disk image.
  const architectures = ['arm64', 'x64'];
  for (const arch of architectures) await forgeMake(arch);
  for (const arch of architectures) {
    await wrap(Platform.MAC, ['dmg'], arch, path.join(out, `Noto-darwin-${arch}`, 'Noto.app'));
  }
} else if (process.platform === 'win32') {
  // Forge has no Windows maker here: it packages, and the wizard and the zip
  // are made from that one package.
  await api.package({ dir: root, interactive: false });
  const packaged = path.join(out, `Noto-win32-${process.arch}`);
  await wrap(Platform.WINDOWS, ['nsis'], process.arch, packaged);

  const portable = path.join(out, '.installer-staging', 'portable');
  await rm(portable, { recursive: true, force: true });
  await cp(packaged, portable, { recursive: true });
  await mkdir(path.join(portable, 'data'));
  await writeFile(path.join(portable, 'data', 'README.txt'), PORTABLE_NOTE, 'utf8');
  await wrap(Platform.WINDOWS, ['zip'], process.arch, portable);
  await rm(path.join(out, '.installer-staging'), { recursive: true, force: true });
} else {
  await forgeMake();
  await wrap(Platform.LINUX, ['AppImage'], process.arch, path.join(out, `Noto-linux-${process.arch}`));
}

const made = artifacts.filter((file) => !/\.(blockmap|yml|yaml)$/.test(file));
for (const artifact of made) process.stdout.write(`${artifact}\n`);
if (made.length === 0) throw new Error(`Nothing was made for ${process.platform}`);
