/**
 * @vitest-environment happy-dom
 *
 * Leaving the Review queue while an answer is on its way back.
 *
 * Y links the name in front and then moves on once the vault answers. Escape
 * pressed before that answer took the page back to the list, and the answer,
 * landing after it, put the finished queue back on screen in the list's
 * place. On a slow machine that is Y then Escape; the packaged review test
 * caught it on CI runners, where the list's counts never came back.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ReviewPage } from '../../src/renderer/plugins/bundled/memory/ReviewPage';
import type { RailPageHost } from '../../src/renderer/plugins/slots';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounted: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  act(() => mounted?.unmount());
  container?.remove();
  mounted = null;
  container = null;
});

const SUGGESTION = {
  id: 'mention:plan.md:1',
  type: 'mention',
  from: 'plan.md',
  to: 'target.md',
  toTitle: '目标设计说明',
  score: 1,
  reason: '',
  line: 3,
  around: ['先读', '目标设计说明', '，再动手。'],
};

/** A rail host whose vault holds back its answer to a link until `release` is called. */
function hostHoldingTheLink() {
  let release: () => void = () => {};
  const ask = (request: { kind: string; ids?: readonly string[] }) => {
    switch (request.kind) {
      case 'summary':
        return Promise.resolve({ state: 'ok', value: { proposals: [], counts: { stale: 0, mention: 1, together: 0 }, dismissed: 0 } });
      case 'suggestions':
        return Promise.resolve({ state: 'ok', value: { items: [SUGGESTION], total: 1 } });
      case 'link':
        return new Promise((resolve) => {
          release = () => resolve({ state: 'ok', value: { linked: request.ids ?? [], outdated: [], busy: [] } });
        });
      default:
        return Promise.resolve({ state: 'ok', value: null });
    }
  };
  const host = {
    review: { ask, subscribe: () => () => {} },
    vault: null,
    git: null,
    folder: () => '/notes',
    subscribe: () => () => {},
    showDiff: () => {},
    openNote: () => {},
  } as unknown as RailPageHost;
  return { host, release: () => release() };
}

/** Let the vault's answers land, and React draw what they changed. */
const settle = () => act(async () => { for (let turn = 0; turn < 5; turn += 1) await Promise.resolve(); });

const press = (target: Element, key: string) =>
  act(() => { target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });

describe('the Review queue', () => {
  it('stays left when the link answered after Escape', async () => {
    const { host, release } = hostHoldingTheLink();
    container = document.createElement('div');
    document.body.append(container);
    mounted = createRoot(container);
    act(() => mounted!.render(createElement(ReviewPage, { host })));
    await settle();

    const start = container.querySelector<HTMLButtonElement>('[data-kind="mention"] [data-testid="review-start"]')!;
    expect(start.disabled).toBe(false);
    act(() => start.click());
    await settle();
    const queue = container.querySelector('[data-testid="review-queue"]')!;
    expect(queue.querySelector('[data-testid="review-card"]')).not.toBeNull();

    // Y, and Escape before the vault has answered.
    await press(queue, 'y');
    await press(queue, 'Escape');
    expect(container.querySelector('[data-testid="review-queue"]')).toBeNull();

    release();
    await settle();
    expect(container.querySelector('[data-testid="review-queue"]')).toBeNull();
    expect(container.querySelector('[data-kind="mention"] [data-testid="review-count"]')?.textContent).toBe('1');
  });
});
