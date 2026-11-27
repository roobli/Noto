/**
 * A diagram, drawn in a frame beside the fence that holds its source.
 *
 * The drawing happens in `diagram.html`, a page sandboxed to nothing: no
 * origin, no bridge to main, no way to reach this page. This side posts the
 * fence's text, the current palette, and `--doc-scale` in, and reads the
 * natural SVG dimensions or an error back.
 *
 * Default fit preference (`settings.diagramFit`, reflected on
 * `:root[data-diagram-fit]`, `true` by default):
 * - When `Fit` is active (by default from Preferences → Editor → Fit large
 *   diagrams to view, or toggled per diagram), an oversized diagram scales
 *   proportionally so both its full width and height fit inside the column &
 *   viewport with zero scrollbars.
 * - When `Fit` is off (globally in Preferences or toggled off on this diagram),
 *   the diagram renders at `intrinsicWidth * docScale` (1:1 text scale matching
 *   smaller diagrams and `docZoom`), scrolling horizontally inside
 *   `.noto-diagram-scroll` when wider than the column.
 * - Hovering or focusing the fence reveals quiet bottom-right `Fit` and
 *   `Full view` actions (matching top-right `.noto-fence-tools`).
 */

import { diagramDialect, toMermaid } from '../../diagram/legacy-diagrams';
import type { DiagramPalette, DiagramReply, DiagramRequest, DiagramScaleUpdate } from '../../diagram/protocol';
import { openDiagramLightbox } from './diagram-lightbox';

/** Typing pauses this long before the drawing is asked for again. */
const REDRAW_DELAY_MS = 150;
/** No drawing is taller than this; a runaway diagram must not take the page. */
const MAX_HEIGHT_PX = 4000;
/** No drawing is wider than this, guarding against pathological layout blowups. */
const MAX_WIDTH_PX = 8000;
/** A drawing that failed while its page was hidden is tried again this many times, once shown. */
const HIDDEN_RETRIES = 2;

const FIT_ICON = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 2.5H2.5v3M10.5 2.5h3v3M5.5 13.5H2.5v-3M10.5 13.5h3v-3"/></svg>';
const EXPAND_ICON = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9"/></svg>';

const frames = new Map<Window, DiagramFrame>();
let installed = false;
let lastObservedTheme = '';
let lastObservedScale = 1;
let lastObservedDiagramFit = true;

/** Current `--doc-scale` from `:root` (`(fontSize * docZoom) / 15 / uiScale`). */
export function docScaleNow(): number {
  const raw = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--doc-scale'));
  return Number.isFinite(raw) && raw > 0 ? raw : 1;
}

/** Global default from Settings → Editor (`true` unless explicitly `'off'`). */
export function defaultDiagramFitNow(): boolean {
  return document.documentElement.dataset.diagramFit !== 'off';
}

function install(): void {
  if (installed) return;
  installed = true;
  lastObservedTheme = document.documentElement.dataset.theme ?? '';
  lastObservedScale = docScaleNow();
  lastObservedDiagramFit = defaultDiagramFitNow();
  window.addEventListener('message', (event) => {
    const source = event.source as Window | null;
    if (!source) return;
    frames.get(source)?.receive(event.data);
  });
  new MutationObserver(() => {
    const theme = document.documentElement.dataset.theme ?? '';
    const scale = docScaleNow();
    const diagramFit = defaultDiagramFitNow();
    const themeChanged = theme !== lastObservedTheme;
    const scaleChanged = Math.abs(scale - lastObservedScale) > 0.002;
    const fitChanged = diagramFit !== lastObservedDiagramFit;
    lastObservedTheme = theme;
    lastObservedScale = scale;
    lastObservedDiagramFit = diagramFit;
    if (themeChanged) {
      for (const frame of frames.values()) frame.redraw();
    } else if (fitChanged) {
      for (const frame of frames.values()) frame.onGlobalFitChanged();
    } else if (scaleChanged) {
      for (const frame of frames.values()) frame.rescale(scale);
    }
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-diagram-fit', 'style'] });
}

function isReply(data: unknown): data is DiagramReply {
  if (typeof data !== 'object' || data === null) return false;
  const record = data as Record<string, unknown>;
  switch (record.type) {
    case 'noto-diagram-ready':
      return true;
    case 'noto-diagram-rendered':
      return typeof record.serial === 'number'
        && typeof record.height === 'number'
        && typeof record.width === 'number';
    case 'noto-diagram-failed':
      return typeof record.serial === 'number'
        && typeof record.message === 'string'
        && (record.detail === undefined || typeof record.detail === 'string')
        && (record.line === undefined || (typeof record.line === 'number' && Number.isFinite(record.line)));
    default:
      return false;
  }
}

/** The palette as it stands, read from the tokens so a theme file is honoured. */
export function paletteNow(): DiagramPalette {
  const style = getComputedStyle(document.documentElement);
  const read = (name: string) => style.getPropertyValue(name).trim();
  return {
    paper: read('--paper'),
    raised: read('--raised'),
    ink: read('--ink'),
    inkStrong: read('--ink-strong'),
    muted: read('--muted'),
    hairline: read('--hairline'),
    lineStrong: read('--line-strong'),
    accent: read('--accent'),
    series: Array.from({ length: 8 }, (_, at) => read(`--chart-${at + 1}`)).filter((colour) => colour.length > 0),
  };
}

/** Mermaid, and Typora's `flow` and `sequence`, which are drawn as mermaid. */
export function isDiagramLanguage(lang: string): boolean {
  return diagramDialect(lang) !== null;
}

export class DiagramFrame {
  readonly dom: HTMLElement;
  private readonly scroller: HTMLElement;
  private readonly frame: HTMLIFrameElement;
  private readonly actions: HTMLElement;
  private readonly fitBtn: HTMLButtonElement;
  private readonly expandBtn: HTMLButtonElement;
  private readonly status: HTMLElement;
  private readonly detail: HTMLPreElement;
  private ready = false;
  private source: string | null = null;
  private injectedExtraLines = 0;
  private failedLine: number | null = null;
  private serial = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private waitingToBeShown = false;
  private hiddenSincePost = false;
  private hiddenRetries = 0;
  /** Per-diagram override (`null` = follow Settings `diagramFit` default). */
  private fitOverride: boolean | null = null;
  /** Latest intrinsic unscaled dimensions (`scale = 1`) of the rendered SVG. */
  private intrinsicSize: { width: number; height: number } | null = null;
  /** Exact scale sent with the most recent render/rescale message. */
  private lastSentScale = 1;
  private readonly shown: ResizeObserver | null;

  constructor(private readonly onEnter: (zeroBasedLine?: number) => void) {
    install();
    this.dom = document.createElement('div');
    this.dom.className = 'noto-diagram';
    this.dom.contentEditable = 'false';
    this.dom.dataset.state = 'loading';

    this.scroller = document.createElement('div');
    this.scroller.className = 'noto-diagram-scroll';

    this.frame = document.createElement('iframe');
    this.frame.className = 'noto-diagram-frame';
    this.frame.title = 'Diagram';
    this.frame.tabIndex = -1;
    this.frame.setAttribute('sandbox', 'allow-scripts');
    this.frame.src = new URL('diagram.html', window.location.href).toString();
    this.frame.addEventListener('load', () => {
      const target = this.frame.contentWindow;
      if (!target) return;
      frames.set(target, this);
      this.ready = true;
      this.post();
    });

    this.scroller.append(this.frame);

    this.actions = document.createElement('div');
    this.actions.className = 'noto-diagram-actions';

    this.fitBtn = document.createElement('button');
    this.fitBtn.type = 'button';
    this.fitBtn.className = 'noto-diagram-action noto-diagram-fit';
    this.fitBtn.dataset.testid = 'diagram-fit';
    this.fitBtn.title = 'Fit whole diagram in view without scrolling (default in Settings > Editor)';
    this.fitBtn.innerHTML = `${FIT_ICON}<span>Fit</span>`;
    this.fitBtn.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
    this.fitBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.toggleFit();
    });

    this.expandBtn = document.createElement('button');
    this.expandBtn.type = 'button';
    this.expandBtn.className = 'noto-diagram-action noto-diagram-expand';
    this.expandBtn.dataset.testid = 'diagram-expand';
    this.expandBtn.title = 'Full-window pan & zoom view (⌥+click diagram)';
    this.expandBtn.innerHTML = `${EXPAND_ICON}<span>Full view</span>`;
    this.expandBtn.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
    this.expandBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.openFullView();
    });

    this.actions.append(this.fitBtn, this.expandBtn);
    this.syncFitAttr();

    this.status = document.createElement('div');
    this.status.className = 'noto-diagram-status';
    this.status.setAttribute('role', 'status');

    this.detail = document.createElement('pre');
    this.detail.className = 'noto-diagram-detail';

    this.dom.append(this.actions, this.scroller, this.status, this.detail);

    this.shown = typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => {
        if (!this.isShown()) {
          this.hiddenSincePost = true;
          return;
        }
        if (this.waitingToBeShown) {
          this.post();
          return;
        }
        if (this.dom.dataset.state === 'rendered' && this.intrinsicSize) {
          this.syncLayout();
          if (this.isFitActive()) {
            const wanted = this.effectiveScaleFor(docScaleNow());
            if (Math.abs(wanted - this.lastSentScale) > 0.01) {
              this.rescale(docScaleNow());
            }
          }
        }
      })
      : null;
    this.shown?.observe(this.dom);

    this.dom.addEventListener('mousedown', (event) => {
      if (event.target instanceof Element && event.target.closest('.noto-diagram-actions')) return;
      if (this.scroller.scrollWidth > this.scroller.clientWidth) {
        const rect = this.scroller.getBoundingClientRect();
        if (event.clientY >= rect.bottom - 16) return;
      }
      event.preventDefault();
      if (event.altKey && this.dom.dataset.state === 'rendered') {
        this.openFullView();
        return;
      }
      this.onEnter(this.failedLine !== null ? Math.max(0, this.failedLine - 1) : undefined);
    });
  }

  private isFitActive(): boolean {
    return this.fitOverride ?? defaultDiagramFitNow();
  }

  private syncFitAttr(): void {
    const active = this.isFitActive();
    this.fitBtn.setAttribute('aria-pressed', String(active));
    if (active) this.dom.dataset.fit = 'true';
    else delete this.dom.dataset.fit;
  }

  /** Called when the user flips `Fit large diagrams to view` in Settings: resets local overrides and applies the new default. */
  onGlobalFitChanged(): void {
    this.fitOverride = null;
    this.syncFitAttr();
    this.rescale(docScaleNow());
  }

  private openFullView(): void {
    if (!this.source) return;
    const unscaled = this.intrinsicSize ?? { width: 800, height: 600 };
    openDiagramLightbox({
      source: this.source,
      palette: paletteNow(),
      dark: document.documentElement.dataset.theme === 'dark',
      font: getComputedStyle(this.dom).fontFamily,
      intrinsicSize: unscaled,
    });
  }

  private toggleFit(): void {
    this.fitOverride = !this.isFitActive();
    this.syncFitAttr();
    this.rescale(docScaleNow());
  }

  private effectiveScaleFor(baseScale: number): number {
    if (!this.isFitActive() || !this.intrinsicSize) return baseScale;
    const unfittedW = this.intrinsicSize.width * baseScale;
    const unfittedH = this.intrinsicSize.height * baseScale;
    const colW = Math.max(240, this.scroller.clientWidth - 4);
    const maxH = Math.max(260, Math.round(window.innerHeight * 0.76));
    const ratioW = colW / Math.max(1, unfittedW);
    const ratioH = maxH / Math.max(1, unfittedH);
    const fitFactor = Math.min(1, ratioW, ratioH);
    return Math.max(0.2, baseScale * fitFactor);
  }

  private syncLayout(): void {
    if (!this.intrinsicSize) return;
    const baseScale = docScaleNow();
    const unfittedW = this.intrinsicSize.width * baseScale;
    const unfittedH = this.intrinsicSize.height * baseScale;
    const colW = this.scroller.clientWidth;
    const maxH = Math.max(260, Math.round(window.innerHeight * 0.76));
    const overflowsWidth = colW > 0 && unfittedW > colW + 4;
    const overflowsHeight = unfittedH > maxH + 16;
    if (overflowsWidth || overflowsHeight) this.dom.dataset.oversized = 'true';
    else delete this.dom.dataset.oversized;
  }

  render(source: string, lang = 'mermaid'): void {
    const mermaid = toMermaid(diagramDialect(lang) ?? 'mermaid', source);
    if ('error' in mermaid) {
      if (this.timer !== null) clearTimeout(this.timer);
      this.timer = null;
      this.source = null;
      this.intrinsicSize = null;
      const hit = /\bline\s+(\d+)\b/i.exec(mermaid.error);
      this.failedLine = hit ? Number(hit[1]) : null;
      this.serial += 1;
      this.frame.style.height = '0px';
      this.frame.style.width = '100%';
      delete this.dom.dataset.wide;
      delete this.dom.dataset.oversized;
      this.dom.dataset.state = 'failed';
      this.status.textContent = `The diagram could not be drawn: ${mermaid.error}`;
      this.detail.textContent = '';
      return;
    }
    if (mermaid.source === this.source) return;
    this.source = mermaid.source;
    this.intrinsicSize = null;
    this.injectedExtraLines = Math.max(0, mermaid.source.split('\n').length - source.split('\n').length);
    this.hiddenRetries = 0;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.post();
    }, REDRAW_DELAY_MS);
  }

  redraw(): void {
    this.post();
  }

  rescale(scale: number): void {
    const target = this.frame.contentWindow;
    if (!this.ready || !target || this.source === null) return;
    if (!this.isShown()) {
      this.waitingToBeShown = true;
      return;
    }
    this.syncFitAttr();
    const effective = this.effectiveScaleFor(scale);
    this.lastSentScale = effective;
    const update: DiagramScaleUpdate = { type: 'noto-diagram-scale', scale: effective };
    target.postMessage(update, '*');
  }

  receive(data: unknown): void {
    if (!isReply(data) || data.type === 'noto-diagram-ready') return;
    if (data.serial !== this.serial) return;
    if (data.type === 'noto-diagram-rendered') {
      if ((data.width <= 16 || data.height <= 24) && (this.hiddenSincePost || !this.isShown()) && this.hiddenRetries < HIDDEN_RETRIES) {
        this.hiddenRetries += 1;
        this.waitingToBeShown = true;
        if (this.isShown()) this.post();
        return;
      }
      const rawW = data.naturalWidth ?? data.width;
      const rawH = data.height;
      const sentScale = this.lastSentScale > 0 ? this.lastSentScale : 1;
      this.intrinsicSize = {
        width: Math.max(1, rawW / sentScale),
        height: Math.max(1, rawH / sentScale),
      };
      this.syncFitAttr();
      this.syncLayout();

      const docScale = docScaleNow();
      // On first render (`intrinsicSize` was unknown before post()), if `Fit`
      // is active and the diagram overflows, immediately shrink it to fit!
      if (this.isFitActive()) {
        const wanted = this.effectiveScaleFor(docScale);
        if (wanted < sentScale - 0.01) {
          this.rescale(docScale);
          return;
        }
      }

      const naturalW = Math.min(Math.max(0, rawW), MAX_WIDTH_PX);
      const colW = this.scroller.clientWidth;
      const isWide = !this.isFitActive() && colW > 0 && naturalW > colW + 2;
      this.frame.style.width = isWide ? `${naturalW}px` : '100%';
      this.frame.style.height = `${Math.min(Math.max(0, rawH), MAX_HEIGHT_PX)}px`;
      if (isWide) this.dom.dataset.wide = 'true';
      else delete this.dom.dataset.wide;
      this.dom.dataset.state = 'rendered';
      this.status.textContent = '';
      this.detail.textContent = '';
      this.failedLine = null;
      this.hiddenRetries = 0;
    } else if ((this.hiddenSincePost || !this.isShown()) && this.hiddenRetries < HIDDEN_RETRIES) {
      this.hiddenRetries += 1;
      this.waitingToBeShown = true;
      if (this.isShown()) this.post();
    } else {
      this.frame.style.height = '0px';
      this.frame.style.width = '100%';
      delete this.dom.dataset.wide;
      delete this.dom.dataset.oversized;
      this.dom.dataset.state = 'failed';
      const userLine = data.line !== undefined ? Math.max(1, data.line - this.injectedExtraLines) : null;
      this.failedLine = userLine;
      const hint = userLine !== null ? ` (click to jump to line ${userLine})` : '';
      this.status.textContent = `The diagram could not be drawn: ${data.message}${hint}`;
      this.detail.textContent = data.detail ?? '';
    }
  }

  destroy(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.shown?.disconnect();
    const target = this.frame.contentWindow;
    if (target) frames.delete(target);
    this.dom.remove();
  }

  private isShown(): boolean {
    return this.dom.isConnected && this.dom.getClientRects().length > 0;
  }

  private post(): void {
    const target = this.frame.contentWindow;
    if (!this.ready || !target || this.source === null) return;
    if (!this.isShown()) {
      this.waitingToBeShown = true;
      return;
    }
    this.waitingToBeShown = false;
    this.hiddenSincePost = false;
    this.serial += 1;
    this.syncFitAttr();
    const baseScale = docScaleNow();
    const effective = this.effectiveScaleFor(baseScale);
    this.lastSentScale = effective;
    const request: DiagramRequest = {
      type: 'noto-diagram-render',
      serial: this.serial,
      source: this.source,
      palette: paletteNow(),
      dark: document.documentElement.dataset.theme === 'dark',
      font: getComputedStyle(this.dom).fontFamily,
      scale: effective,
    };
    target.postMessage(request, '*');
    if (this.dom.dataset.state !== 'rendered') this.dom.dataset.state = 'rendering';
  }
}
