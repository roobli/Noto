import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  appIconSvg,
  LAYERS_GLYPH,
  MARK_COLOURS,
  MARK_WAYS,
  RIBBON,
  ribbonBreath,
  ribbonPaths,
  seeds,
  STEP_GLYPH,
} from '../../src/shared/brand/mark';
import {
  buildKind,
  buildWords,
  problemReportUrl,
  releaseNotesUrl,
  sourceUrl,
  versionInfo,
  type BuildInfo,
} from '../../src/shared/build-info';
import { isOpenableExternalUrl } from '../../src/shared/workspace/v1/validate';
import { allGuideEntries, GUIDE_EDITION, GUIDE_RELEASES, releaseOfEdition } from '../../src/renderer/guide/entries';
import { parseChangelog, releasesFrom } from '../../src/renderer/about/news';

const commands = (d: string) => d.replace(/[^MLZ]/g, '');

describe('the ribbon', () => {
  it('draws two closed faces whose commands never change, so every breath can be tweened', () => {
    const rest = ribbonPaths();
    const frames = ribbonBreath(9);
    expect(rest.front.endsWith('Z')).toBe(true);
    expect(rest.back.endsWith('Z')).toBe(true);
    for (const frame of frames) {
      expect(commands(frame.front)).toBe(commands(rest.front));
      expect(commands(frame.back)).toBe(commands(rest.back));
    }
    // A breath starts and ends at rest.
    expect(frames[0]).toEqual(ribbonPaths({ ...RIBBON }));
    expect(frames[frames.length - 1]!.front).toBe(frames[0]!.front);
  });

  it('stays inside its 256 grid', () => {
    for (const d of Object.values(ribbonPaths())) {
      const numbers = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
      expect(Math.min(...numbers)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...numbers)).toBeLessThanOrEqual(256);
    }
  });

  it('has an icon for every colourway on both tiles, and the one a build ships is ink and ember on light', async () => {
    for (const way of MARK_WAYS) {
      expect(MARK_COLOURS[way].name.length).toBeGreaterThan(0);
      for (const night of [false, true]) expect(appIconSvg(way, night)).toContain(ribbonPaths(RIBBON, 2).front);
    }
    const shipped = await readFile(new URL('../../resources/icon/noto.svg', import.meta.url), 'utf8');
    expect(shipped).toBe(appIconSvg('ink-ember', false));
  });

  it('packs seeds outward by the golden angle, small at the heart', () => {
    const head = seeds(34);
    expect(head).toHaveLength(34);
    const reach = (seed: { x: number; y: number }) => Math.hypot(seed.x - 128, seed.y - 128);
    expect(reach(head[0]!)).toBeLessThan(reach(head[33]!));
    expect(head[0]!.r).toBeLessThan(head[33]!.r);
  });

  it('cuts the step and the layers for a 16 box', () => {
    for (const d of [STEP_GLYPH, LAYERS_GLYPH]) {
      const numbers = d.replace(/[a-zA-Z]/g, ' ').trim().split(/[\s,]+/).map(Number);
      expect(numbers.every(Number.isFinite)).toBe(true);
    }
  });
});

describe('what a build says about itself', () => {
  const release: BuildInfo = { version: '0.1.2', commit: '3fbd00c', tag: 'v0.1.2', dirty: false, date: '2026-12-05' };
  const local: BuildInfo = { version: '0.1.2', commit: '4a8341c', tag: null, dirty: true, date: '2026-12-11' };

  it('calls only a clean build of its own tag a release', () => {
    expect(buildKind(release)).toBe('release');
    expect(buildKind({ ...release, version: '0.2.0-alpha.1', tag: 'v0.2.0-alpha.1' })).toBe('prerelease');
    expect(buildKind({ ...release, dirty: true })).toBe('local');
    expect(buildKind({ ...release, tag: 'v0.1.1' })).toBe('local');
    expect(buildWords(release)).toEqual({ lead: 'Stable', rest: ' · 3fbd00c · 2026-12-05' });
    expect(buildWords(local)).toEqual({ lead: 'Local build', rest: ' 4a8341c+ · not a release · 2026-12-11' });
  });

  it('copies what a problem report needs, and opens the report on GitHub, filled in', () => {
    const info = versionInfo({ platform: 'darwin', arch: 'arm64', os: '27.0', electron: '44.0.0', chrome: '152.0.0.0' }, release);
    expect(info).toBe('Noto 0.1.2 · Stable · 3fbd00c · 2026-12-05\nmacOS 27.0 arm64\nElectron 44.0.0, Chromium 152.0.0.0');
    const url = problemReportUrl(info);
    expect(isOpenableExternalUrl(url)).toBe(true);
    expect(decodeURIComponent(url)).toContain('Electron 44.0.0');
    expect(sourceUrl(release)).toBe('https://github.com/roobli/Noto/tree/3fbd00c');
    expect(releaseNotesUrl('0.1.2')).toBe('https://github.com/roobli/Noto/releases/tag/v0.1.2');
  });
});

describe("What's New", () => {
  it('reads each bullet of the real changelog down to its headline', async () => {
    const log = parseChangelog(await readFile(new URL('../../CHANGELOG.md', import.meta.url), 'utf8'));
    const shipped = log.get('0.1.2');
    expect(shipped).toBeDefined();
    expect(shipped!.added.length + shipped!.changed.length + shipped!.fixed.length).toBeGreaterThan(5);
    for (const section of log.values()) {
      for (const line of [...section.added, ...section.changed, ...section.fixed]) {
        expect(line).not.toMatch(/\*\*|^\s|\s$/);
        expect(line.length).toBeGreaterThan(0);
      }
    }
  });

  it('places every guide entry in a release, or in the one being made', () => {
    expect(GUIDE_RELEASES.every(([edition], index) => index === 0 || edition >= GUIDE_RELEASES[index - 1]![0])).toBe(true);
    expect(releaseOfEdition(1)).toBe('0.1.0');
    expect(releaseOfEdition(11)).toBe('0.1.2');
    expect(releaseOfEdition(GUIDE_EDITION)).toEqual(GUIDE_EDITION > GUIDE_RELEASES.at(-1)![0] ? null : expect.any(String));
    const releases = releasesFrom(allGuideEntries(true), new Map());
    const placed = releases.reduce((sum, release) => sum + release.entries.length, 0);
    expect(placed).toBe(allGuideEntries(true).length);
  });

  it('does not let the changelog announce a feature the guide does not teach', async () => {
    const log = parseChangelog(await readFile(new URL('../../CHANGELOG.md', import.meta.url), 'utf8'));
    const added = log.get('Unreleased')?.added.length ?? 0;
    if (added === 0) return;
    // Something is added and unreleased: the guide has an entry newer than the last release.
    expect(GUIDE_EDITION).toBeGreaterThan(GUIDE_RELEASES.at(-1)![0]);
    expect(allGuideEntries(true).some((entry) => releaseOfEdition(entry.since ?? 1) === null)).toBe(true);
  });
});

describe('the components list', () => {
  it('takes every license shape the inventory holds', async () => {
    const { inventoryRows, licenseName } = await import('../../src/renderer/about/About');
    expect(licenseName('MIT')).toBe('MIT');
    expect(licenseName([{ type: 'MIT', url: 'http://example.com' }])).toBe('MIT');
    expect(licenseName([{ type: 'MIT' }, 'Apache-2.0'])).toBe('MIT OR Apache-2.0');
    expect(licenseName(undefined)).toBe('Unknown');
    const inventory = JSON.parse(await readFile(new URL('../../resources/provenance/THIRD_PARTY_INVENTORY.json', import.meta.url), 'utf8'));
    const rows = inventoryRows(inventory.packages);
    expect(rows.length).toBe(inventory.packages.length);
    expect(rows.every((row) => typeof row.license === 'string' && row.license.length > 0)).toBe(true);
  });
});

describe('a folder below the open one', () => {
  it('goes by whole names', async () => {
    const { insideFolder } = await import('../../src/renderer/inside-folder');
    expect(insideFolder('/vault/notes', '/vault')).toBe(true);
    expect(insideFolder('/vault/notes', '/vault/')).toBe(true);
    expect(insideFolder('C:\\vault\\notes', 'C:\\vault')).toBe(true);
    expect(insideFolder('/vault-archive/x', '/vault')).toBe(false);
    expect(insideFolder('/vault', '/vault')).toBe(false);
    expect(insideFolder('/vault/', '/vault')).toBe(false);
  });
});

describe('the logo board', () => {
  it('is one file that needs nothing beside it, and the svg files a note links are plain images', async () => {
    const { execFileSync } = await import('node:child_process');
    const { mkdtempSync, readFileSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const path = await import('node:path');
    const dir = mkdtempSync(path.join(tmpdir(), 'noto-board-'));
    try {
      execFileSync(process.execPath, ['scripts/make-logo-board.mts', path.join(dir, 'logo.html'), dir], { stdio: 'pipe' });
      const html = readFileSync(path.join(dir, 'logo.html'), 'utf8');
      expect(html).not.toMatch(/<script|<link|\bsrc=|@import|url\((?!#)/);
      expect(html).toContain('<symbol id="ribbon-live"');
      for (const name of ['noto-icon.svg', 'noto-icon-dark.svg', 'noto-mark.svg', 'noto-family.svg']) {
        const svg = readFileSync(path.join(dir, name), 'utf8');
        expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
        expect(svg).not.toMatch(/<script|var\(--|href=/);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('stepping through commits faster than git answers', () => {
  it('goes only as far as an answer has said there is', async () => {
    const { olderExists } = await import('../../src/renderer/plugins/bundled/changes/commit-card');
    const answer = (back: number, more: boolean, nearby: number[]) => ({
      state: 'ok' as const, scope: 'commit' as const, back, files: [], commit: null, more, truncated: false, total: 45,
      nearby: nearby.map((at) => ({ back: at, short: 'abcdef0', subject: 's', date: '2026-12-11T08:00:00Z' })),
    });
    // The answer for 43 lists 44 as the last there is: 43 may step, 44 may not.
    const at43 = answer(43, true, [37, 38, 39, 40, 41, 42, 43, 44]);
    expect(olderExists(at43, 43)).toBe(true);
    expect(olderExists(at43, 44)).toBe(false);
    expect(olderExists(answer(44, false, [44]), 44)).toBe(false);
    expect(olderExists(null, 0)).toBe(false);
    expect(olderExists(answer(10_000, true, []), 10_000)).toBe(false);
  });
});
