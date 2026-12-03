import { describe, expect, it } from 'vitest';
import type { OutlineEntry } from '../../src/renderer/outline';
import { filterOutlineCandidates, prepareOutlineCandidates } from '../../src/renderer/QuickOutline';
import { activeSampledTickBlock, sampleSpineTicks } from '../../src/renderer/OutlineSpine';
import { selectRailTab, stepRailToggle, stepSearchRail } from '../../src/renderer/rail-state';

describe('stepRailToggle, stepSearchRail & selectRailTab', () => {
  it('opens a closed rail on the requested view and closes it when pressed again', () => {
    const first = stepRailToggle({ open: false, view: 'files', returnView: null }, 'outline');
    expect(first).toEqual({ open: true, view: 'outline', returnView: null });

    const second = stepRailToggle(first, 'outline');
    expect(second).toEqual({ open: false, view: 'outline', returnView: null });
  });

  it('returns to Files instead of closing the rail when Outline was entered from Files', () => {
    const onFiles = { open: true, view: 'files' as const, returnView: null };
    const onOutline = stepRailToggle(onFiles, 'outline');
    expect(onOutline).toEqual({ open: true, view: 'outline', returnView: 'files' });

    // Pressing ⌃2 a second time steps back to Files rather than shutting the rail!
    const back = stepRailToggle(onOutline, 'outline');
    expect(back).toEqual({ open: true, view: 'files', returnView: null });
  });

  it('preserves returnView across non-Files switches (including plugin pages like Changes) and clears it when Files is chosen directly', () => {
    const onFiles = { open: true, view: 'files' as const, returnView: null };
    const onOutline = stepRailToggle(onFiles, 'outline');
    const onChanges = stepRailToggle(onOutline, 'page:dev.lr00rl.noto.changes:changes');
    expect(onChanges).toEqual({ open: true, view: 'page:dev.lr00rl.noto.changes:changes', returnView: 'files' });

    // Pressing ⌃3 again returns straight to Files!
    expect(stepRailToggle(onChanges, 'page:dev.lr00rl.noto.changes:changes')).toEqual({ open: true, view: 'files', returnView: null });

    // Or pressing ⌃1 directly goes to Files with returnView cleared, and ⌃1 again closes the rail
    const directFiles = stepRailToggle(onOutline, 'files');
    expect(directFiles).toEqual({ open: true, view: 'files', returnView: null });
    expect(stepRailToggle(directFiles, 'files')).toEqual({ open: false, view: 'files', returnView: null });
  });

  it('re-focuses Search without discarding results when focus left the search box, and steps back when Search already has focus', () => {
    const onFiles = { open: true, view: 'files' as const, returnView: null };
    const opened = stepSearchRail(onFiles, false);
    expect(opened).toEqual({
      next: { open: true, view: 'search', returnView: 'files' },
      refocusSearch: true,
    });

    // User clicked into the note (`searchInputFocused = false`) and pressed ⇧⌘F / ⌃3 to refine: keep Search open!
    const refine = stepSearchRail(opened.next, false);
    expect(refine).toEqual({
      next: { open: true, view: 'search', returnView: 'files' },
      refocusSearch: true,
    });

    // Search input already holds focus (`searchInputFocused = true`): step back to Files!
    const backToFiles = stepSearchRail(opened.next, true);
    expect(backToFiles).toEqual({
      next: { open: true, view: 'files', returnView: null },
      refocusSearch: false,
    });

    // And when opened from a closed rail, pressing ⌃3 while focused closes the rail symmetrically.
    const fromClosed = stepSearchRail({ open: false, view: 'files', returnView: null }, false);
    expect(fromClosed.next).toEqual({ open: true, view: 'search', returnView: null });
    expect(stepSearchRail(fromClosed.next, true)).toEqual({
      next: { open: false, view: 'search', returnView: null },
      refocusSearch: false,
    });
  });

  it('records returnView when clicking Outline tab from Files', () => {
    const onFiles = { open: true, view: 'files' as const, returnView: null };
    const clicked = selectRailTab(onFiles, 'outline');
    expect(clicked).toEqual({ open: true, view: 'outline', returnView: 'files' });
    expect(stepRailToggle(clicked, 'outline')).toEqual({ open: true, view: 'files', returnView: null });
  });
});

describe('prepareOutlineCandidates & filterOutlineCandidates', () => {
  const sample: readonly OutlineEntry[] = [
    { blockIndex: 0, depth: 1, text: 'Architecture Overview' },
    { blockIndex: 4, depth: 2, text: 'Control Plane' },
    { blockIndex: 7, depth: 4, text: 'Token Signing' }, // skipped H3 on purpose
    { blockIndex: 12, depth: 2, text: 'Data Plane' },
    { blockIndex: 16, depth: 3, text: 'Token Signing' }, // duplicate leaf heading under different parent
  ];

  it('computes normalized tree indent and parent breadcrumbs even when heading levels skip', () => {
    const prepared = prepareOutlineCandidates(sample);
    expect(prepared.map((c) => ({ indent: c.treeIndent, crumb: c.crumb }))).toEqual([
      { indent: 0, crumb: '' },
      { indent: 1, crumb: 'Architecture Overview' },
      { indent: 2, crumb: 'Architecture Overview › Control Plane' },
      { indent: 1, crumb: 'Architecture Overview' },
      { indent: 2, crumb: 'Architecture Overview › Data Plane' },
    ]);
  });

  it('filters by heading text or ancestor breadcrumb and strips leading # characters', () => {
    const prepared = prepareOutlineCandidates(sample);
    expect(filterOutlineCandidates(prepared, '   ').items).toHaveLength(5);
    expect(filterOutlineCandidates(prepared, '##').items).toHaveLength(5);

    // Multi-token query matching parent + leaf disambiguates identical subheadings
    const dataToken = filterOutlineCandidates(prepared, '# data token');
    expect(dataToken.terms).toBe('data token');
    expect(dataToken.items.map((i) => i.entry.blockIndex)).toEqual([16]);
  });
});

describe('sampleSpineTicks & activeSampledTickBlock (zero scroll jitter)', () => {
  it('samples a fixed tick array independent of currentHeading and maps currentHeading to the nearest tick', () => {
    const many: OutlineEntry[] = Array.from({ length: 80 }, (_, idx) => ({
      blockIndex: idx * 2,
      depth: (idx % 3) + 1,
      text: `Section ${idx}`,
    }));
    const sampled = sampleSpineTicks(many, 20);
    expect(sampled).toHaveLength(20);
    expect(sampled[0]!.blockIndex).toBe(0);
    expect(sampled[sampled.length - 1]!.blockIndex).toBe(158);

    // Scrolling through headings never changes the sampled array length or positions;
    // `activeSampledTickBlock` smoothly selects the nearest sampled tick <= currentHeading.
    const litAt34 = activeSampledTickBlock(sampled, 34);
    expect(sampled.some((entry) => entry.blockIndex === litAt34)).toBe(true);
    expect(litAt34).toBeLessThanOrEqual(34);
    expect(activeSampledTickBlock(sampled, 0)).toBe(0);
    expect(activeSampledTickBlock(sampled, 158)).toBe(158);
  });
});
