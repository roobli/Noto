/**
 * Writes the app icon's source drawings from `src/shared/brand/mark.ts`:
 * `resources/icon/noto.svg`, the icon a build ships (ink and ember on a light
 * tile), and `resources/icon/ways/*.svg`, one per colourway and tile, which a
 * reader can pick in Settings > Appearance. `pnpm icons` then draws the files
 * each platform wants from them.
 *
 * Run with `node scripts/make-mark.mts` (Node strips the types).
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appIconSvg, MARK_WAYS } from '../src/shared/brand/mark.ts';

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'resources', 'icon');
mkdirSync(path.join(here, 'ways'), { recursive: true });
writeFileSync(path.join(here, 'noto.svg'), appIconSvg('ink-ember', false));
for (const way of MARK_WAYS) {
  for (const night of [false, true]) {
    writeFileSync(path.join(here, 'ways', `${way}-${night ? 'dark' : 'light'}.svg`), appIconSvg(way, night));
  }
}
console.log('mark drawings written to', here);
