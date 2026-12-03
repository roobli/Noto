import { describe, expect, it } from 'vitest';
import { swipeBridgePath } from '../../src/main/trackpad-swipe';
import { swipeKeptBy, swipeWays } from '../../src/renderer/swipe';
import { EMPTY_TRAIL } from '../../src/renderer/trail';
import { isWorkspaceSwipeAnswerV1, isWorkspaceSwipeEventV1, isWorkspaceSwipeQueryV1 } from '../../src/shared/workspace/v1/validate';

/** Just enough of an element for the walk: its selectors, its widths, its parent and its overflow. */
interface Fake {
  readonly name: string;
  readonly classes?: string;
  readonly role?: string;
  readonly scrollWidth?: number;
  readonly clientWidth?: number;
  readonly overflowX?: string;
  readonly parentElement: Fake | null;
}

function element(spec: Omit<Fake, 'parentElement'>, parentElement: Fake | null = null): Element {
  const fake = {
    ...spec,
    parentElement,
    scrollWidth: spec.scrollWidth ?? 100,
    clientWidth: spec.clientWidth ?? 100,
    matches(selector: string) {
      return selector.split(',').map((part) => part.trim()).some((part) => {
        if (part === '[role="dialog"]') return spec.role === 'dialog';
        if (part === '[class*="scrim"]') return (spec.classes ?? '').includes('scrim');
        if (part.startsWith('.')) return (spec.classes ?? '').split(' ').includes(part.slice(1));
        return false;
      });
    },
  };
  return fake as unknown as Element;
}

const view = { getComputedStyle: (target: Element) => ({ overflowX: (target as unknown as Fake).overflowX ?? 'visible' }) as CSSStyleDeclaration };

describe('where a two-finger swipe may go back or forward', () => {
  const page = element({ name: 'page', classes: 'canvas-scroll', overflowX: 'hidden' });
  const paragraph = element({ name: 'p' }, page as unknown as Fake);

  it('lets prose go either way the trail goes', () => {
    expect(swipeKeptBy(paragraph, view)).toBe(false);
    expect(swipeWays(paragraph, { back: ['/a.md'], forward: [], current: '/b.md' }, view)).toEqual({ back: true, forward: false });
    expect(swipeWays(paragraph, EMPTY_TRAIL, view)).toEqual({ back: false, forward: false });
  });

  it('leaves the gesture to anything under the fingers that scrolls sideways', () => {
    const scroller = element({ name: 'table-scroll', classes: 'noto-table-scroll', overflowX: 'auto', scrollWidth: 900, clientWidth: 600 }, page as unknown as Fake);
    const cell = element({ name: 'td' }, scroller as unknown as Fake);
    expect(swipeKeptBy(cell, view)).toBe(true);
    expect(swipeWays(cell, { back: ['/a.md'], forward: ['/c.md'], current: '/b.md' }, view)).toEqual({ back: false, forward: false });
    // A scroller whose content fits does not scroll, so it keeps nothing.
    const fits = element({ name: 'table-scroll', overflowX: 'auto', scrollWidth: 600, clientWidth: 600 }, page as unknown as Fake);
    expect(swipeKeptBy(element({ name: 'td' }, fits as unknown as Fake), view)).toBe(false);
    // Clipped is not scrollable.
    const clipped = element({ name: 'clip', overflowX: 'hidden', scrollWidth: 900, clientWidth: 600 }, page as unknown as Fake);
    expect(swipeKeptBy(element({ name: 'span' }, clipped as unknown as Fake), view)).toBe(false);
  });

  it('leaves it to a sheet over the page, and to nothing at all', () => {
    const scrim = element({ name: 'scrim', classes: 'quick-scrim' });
    expect(swipeKeptBy(element({ name: 'row' }, scrim as unknown as Fake), view)).toBe(true);
    expect(swipeKeptBy(element({ name: 'panel', role: 'dialog' }), view)).toBe(true);
    expect(swipeKeptBy(element({ name: 'stage', classes: 'noto-diagram-lightbox' }), view)).toBe(true);
    expect(swipeKeptBy(null, view)).toBe(true);
  });
});

describe('the swipe messages', () => {
  it('accept what main and the renderer send, and nothing else', () => {
    expect(isWorkspaceSwipeQueryV1({ version: 1, serial: 3, x: 10.5, y: 400 })).toBe(true);
    expect(isWorkspaceSwipeQueryV1({ version: 1, serial: 0, x: 10, y: 4 })).toBe(false);
    expect(isWorkspaceSwipeQueryV1({ version: 1, serial: 3, x: Number.NaN, y: 4 })).toBe(false);
    expect(isWorkspaceSwipeAnswerV1({ version: 1, serial: 3, back: true, forward: false })).toBe(true);
    expect(isWorkspaceSwipeAnswerV1({ version: 1, serial: 3, back: 'yes', forward: false })).toBe(false);
    expect(isWorkspaceSwipeEventV1({ version: 1, phase: 'changed', amount: -0.4, complete: false })).toBe(true);
    expect(isWorkspaceSwipeEventV1({ version: 1, phase: 'changed', amount: 1.5, complete: false })).toBe(false);
    expect(isWorkspaceSwipeEventV1({ version: 1, phase: 'stationary', amount: 0, complete: false })).toBe(false);
    expect(isWorkspaceSwipeEventV1({ version: 1, phase: 'ended', amount: 1, complete: true, extra: 1 })).toBe(false);
  });

  it('find the bundle in the app, and beside the sources in development', () => {
    expect(swipeBridgePath(true, '/App/Contents/Resources', '/ignored')).toBe('/App/Contents/Resources/resources/native/trackpad-swipe.node');
    expect(swipeBridgePath(false, '/ignored', '/repo')).toBe('/repo/resources/native/trackpad-swipe.node');
  });
});
