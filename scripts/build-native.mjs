/**
 * Builds the one native piece Noto has: the trackpad swipe bridge on macOS
 * (`native/trackpad-swipe/`). A plain N-API bundle compiled with clang
 * against the headers of the Node running this script, so it needs neither
 * node-gyp nor Electron's headers, and N-API keeps it loading across
 * Electron upgrades. One universal file serves the arm64 and x64 builds.
 *
 * Written under `resources/native/`, which `extraResource` ships and git
 * ignores. Run by the packaging hook in `forge.config.ts`; anywhere but macOS
 * it does nothing, and the app goes on without the swipe.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'native', 'trackpad-swipe', 'trackpad-swipe.mm');
export const nativeOutput = path.join(root, 'resources', 'native', 'trackpad-swipe.node');

export function buildNative() {
  if (process.platform !== 'darwin') return null;
  const include = path.join(path.dirname(path.dirname(process.execPath)), 'include', 'node');
  if (!existsSync(path.join(include, 'node_api.h'))) {
    throw new Error(`No N-API headers beside this Node (${include}); install Node from nodejs.org or nvm.`);
  }
  if (existsSync(nativeOutput) && statSync(nativeOutput).mtimeMs >= statSync(source).mtimeMs) return nativeOutput;
  mkdirSync(path.dirname(nativeOutput), { recursive: true });
  execFileSync('xcrun', [
    'clang++', '-std=c++17', '-fobjc-arc', '-O2', '-Wall', '-Wextra', '-Wno-unused-parameter',
    '-arch', 'arm64', '-arch', 'x86_64', '-mmacosx-version-min=12.0',
    '-bundle', '-undefined', 'dynamic_lookup', '-I', include,
    '-framework', 'AppKit', '-o', nativeOutput, source,
  ], { stdio: 'inherit' });
  return nativeOutput;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const built = buildNative();
  console.log(built ? `native: ${path.relative(root, built)}` : 'native: nothing to build on this platform');
}
