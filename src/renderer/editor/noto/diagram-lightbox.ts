/**
 * Full-viewport diagram viewer ("Full view" / "一口气全看到"):
 *
 * The main renderer sets strict `style-src 'self'`, which blocks Mermaid's
 * inline SVG `<style>` tags if an SVG is appended directly into `index.html`.
 * `openDiagramLightbox` therefore renders the diagram's SVG inside a dedicated
 * `sandbox="allow-scripts"` `diagram.html` frame (the exact same isolated
 * non-origin context as inline diagrams), sized to its full intrinsic coordinate
 * bounds and transformed by CSS `translate` + `scale` on an outer wrapper!
 *
 * Wait-free & crystal-clear:
 * - Opens in **Fit all** (`fit` mode): computes `min(availW / baseW, availH / baseH)`
 *   so BOTH the entire width and the entire height of even a huge architecture
 *   or ER diagram sit comfortably inside the window at once: zero horizontal
 *   scrollbars, zero vertical scrollbars.
 * - Wheel / trackpad pinch zooms smoothly around the cursor (`15%` to `400%`),
 *   and dragging anywhere pans 1:1 with pointer capture.
 * - Minimal top-right bar offers `Fit all` (`0`), `1:1` (`1`), live zoom %,
 *   and `Esc` / backdrop click to close.
 */

import type { DiagramPalette, DiagramReply, DiagramRequest, DiagramScaleUpdate } from '../../diagram/protocol';

const MIN_ZOOM = 0.15;
const MAX_ZOOM = 4;

let activeScrim: HTMLElement | null = null;

export function closeDiagramLightbox(): void {
  if (!activeScrim) return;
  const el = activeScrim;
  activeScrim = null;
  el.remove();
}

export interface LightboxDiagramInput {
  readonly source: string;
  readonly palette: DiagramPalette;
  readonly dark: boolean;
  readonly font: string;
  readonly intrinsicSize: { readonly width: number; readonly height: number };
}

export function openDiagramLightbox(input: LightboxDiagramInput): void {
  closeDiagramLightbox();

  const doc = globalThis.document;
  let baseW = Math.max(120, input.intrinsicSize.width || 800);
  let baseH = Math.max(80, input.intrinsicSize.height || 600);

  const scrim = doc.createElement('div');
  scrim.className = 'noto-diagram-lightbox';
  scrim.setAttribute('role', 'dialog');
  scrim.setAttribute('aria-modal', 'true');
  scrim.setAttribute('aria-label', 'Diagram full view');
  scrim.dataset.testid = 'diagram-lightbox';

  const bar = doc.createElement('div');
  bar.className = 'noto-diagram-lightbox-bar';

  const fitBtn = doc.createElement('button');
  fitBtn.type = 'button';
  fitBtn.className = 'noto-diagram-lightbox-btn is-on';
  fitBtn.dataset.testid = 'diagram-lightbox-fit';
  fitBtn.textContent = 'Fit all';
  fitBtn.title = 'Fit whole diagram in window (0)';

  const oneBtn = doc.createElement('button');
  oneBtn.type = 'button';
  oneBtn.className = 'noto-diagram-lightbox-btn';
  oneBtn.dataset.testid = 'diagram-lightbox-100';
  oneBtn.textContent = '1:1';
  oneBtn.title = 'Actual size (1)';

  const readout = doc.createElement('span');
  readout.className = 'noto-diagram-lightbox-zoom';
  readout.dataset.testid = 'diagram-lightbox-zoom';

  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'noto-diagram-lightbox-btn';
  closeBtn.dataset.testid = 'diagram-lightbox-close';
  closeBtn.setAttribute('aria-label', 'Close full view');
  closeBtn.title = 'Close (Esc)';
  closeBtn.textContent = 'Esc';

  bar.append(fitBtn, oneBtn, readout, closeBtn);

  const stage = doc.createElement('div');
  stage.className = 'noto-diagram-lightbox-stage';
  stage.dataset.testid = 'diagram-lightbox-stage';

  const canvas = doc.createElement('div');
  canvas.className = 'noto-diagram-lightbox-canvas';
  canvas.dataset.testid = 'diagram-lightbox-canvas';

  const frame = doc.createElement('iframe');
  frame.className = 'noto-diagram-lightbox-frame';
  frame.title = 'Expanded diagram';
  frame.tabIndex = -1;
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.src = new URL('diagram.html', window.location.href).toString();
  frame.style.width = `${baseW}px`;
  frame.style.height = `${baseH}px`;

  canvas.append(frame);
  stage.append(canvas);
  scrim.append(bar, stage);
  doc.body.append(scrim);
  activeScrim = scrim;

  let scale = 1;
  let panX = 0;
  let panY = 0;
  let mode: 'fit' | 'free' = 'fit';
  let frameReady = false;
  let postedScaleTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Re-rasterize the vector SVG inside the sandboxed iframe at crisp native
   * resolution once zoom settles, while using instant GPU `transform` during
   * live wheel/drag gestures!
   */
  const syncVisual = (settleVector = false) => {
    canvas.style.setProperty('--lb-x', `${Math.round(panX * 2) / 2}px`);
    canvas.style.setProperty('--lb-y', `${Math.round(panY * 2) / 2}px`);
    canvas.style.setProperty('--lb-scale', String(scale));
    readout.textContent = `${Math.round(scale * 100)}%`;
    fitBtn.classList.toggle('is-on', mode === 'fit');
    oneBtn.classList.toggle('is-on', mode === 'free' && Math.abs(scale - 1) < 0.01);

    if (settleVector && frameReady && frame.contentWindow) {
      if (postedScaleTimer !== null) clearTimeout(postedScaleTimer);
      postedScaleTimer = setTimeout(() => {
        postedScaleTimer = null;
        const msg: DiagramScaleUpdate = { type: 'noto-diagram-scale', scale: 1 };
        frame.contentWindow?.postMessage(msg, '*');
      }, 120);
    }
  };

  const fitToWindow = () => {
    const padX = 72;
    const padY = 96;
    const availW = Math.max(200, window.innerWidth - padX);
    const availH = Math.max(160, window.innerHeight - padY);
    scale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.min(availW / baseW, availH / baseH)));
    panX = 0;
    panY = 0;
    mode = 'fit';
    syncVisual(false);
  };

  const setOneToOne = () => {
    scale = 1;
    panX = 0;
    panY = 0;
    mode = 'free';
    syncVisual(false);
  };

  fitToWindow();

  const onMessage = (event: MessageEvent) => {
    if (event.source !== frame.contentWindow) return;
    const data = event.data as DiagramReply | null;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'noto-diagram-rendered') {
      const rw = data.naturalWidth || data.width;
      const rh = data.height;
      if (rw > 16 && rh > 16) {
        baseW = rw;
        baseH = rh;
        frame.style.width = `${baseW}px`;
        frame.style.height = `${baseH}px`;
        scrim.dataset.ready = 'true';
        if (mode === 'fit') fitToWindow();
      }
    }
  };
  window.addEventListener('message', onMessage);

  frame.addEventListener('load', () => {
    frameReady = true;
    const req: DiagramRequest = {
      type: 'noto-diagram-render',
      serial: 1,
      source: input.source,
      palette: input.palette,
      dark: input.dark,
      font: input.font,
      scale: 1,
    };
    frame.contentWindow?.postMessage(req, '*');
  });

  fitBtn.addEventListener('click', (e) => { e.stopPropagation(); fitToWindow(); });
  oneBtn.addEventListener('click', (e) => { e.stopPropagation(); setOneToOne(); });
  closeBtn.addEventListener('click', (e) => { e.stopPropagation(); close(); });

  let dragged = false;
  stage.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    dragged = false;
    const startX = event.clientX;
    const startY = event.clientY;
    const originX = panX;
    const originY = panY;
    stage.setPointerCapture(event.pointerId);
    stage.classList.add('is-dragging');

    const onMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      if (Math.abs(dx) + Math.abs(dy) > 3) {
        dragged = true;
        mode = 'free';
      }
      panX = originX + dx;
      panY = originY + dy;
      syncVisual(false);
    };
    const onEnd = (endEvent: PointerEvent) => {
      stage.classList.remove('is-dragging');
      stage.releasePointerCapture(endEvent.pointerId);
      stage.removeEventListener('pointermove', onMove);
      stage.removeEventListener('pointerup', onEnd);
      stage.removeEventListener('pointercancel', onEnd);
      if (!dragged) {
        const box = canvas.getBoundingClientRect();
        const insideDiagram = endEvent.clientX >= box.left
          && endEvent.clientX <= box.right
          && endEvent.clientY >= box.top
          && endEvent.clientY <= box.bottom;
        if (!insideDiagram) close();
      }
    };
    stage.addEventListener('pointermove', onMove);
    stage.addEventListener('pointerup', onEnd);
    stage.addEventListener('pointercancel', onEnd);
  });

  stage.addEventListener('dblclick', (event) => {
    event.preventDefault();
    if (mode === 'fit') setOneToOne();
    else fitToWindow();
  });

  stage.addEventListener('wheel', (event) => {
    event.preventDefault();
    const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.008 : 0.002));
    const nextScale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale * factor));
    if (Math.abs(nextScale - scale) < 0.0005) return;
    const box = stage.getBoundingClientRect();
    const cx = event.clientX - (box.left + box.width / 2);
    const cy = event.clientY - (box.top + box.height / 2);
    const ratio = nextScale / scale;
    panX = cx - (cx - panX) * ratio;
    panY = cy - (cy - panY) * ratio;
    scale = nextScale;
    mode = 'free';
    syncVisual(false);
  }, { passive: false });

  const onKey = (event: KeyboardEvent) => {
    if (!activeScrim) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === '0') {
      event.preventDefault();
      fitToWindow();
    } else if (event.key === '1') {
      event.preventDefault();
      setOneToOne();
    } else if (event.key === '=' || event.key === '+') {
      event.preventDefault();
      scale = Math.min(MAX_ZOOM, scale * 1.2);
      mode = 'free';
      syncVisual(false);
    } else if (event.key === '-') {
      event.preventDefault();
      scale = Math.max(MIN_ZOOM, scale / 1.2);
      mode = 'free';
      syncVisual(false);
    }
  };
  const onResize = () => {
    if (mode === 'fit') fitToWindow();
  };

  function close(): void {
    if (postedScaleTimer !== null) clearTimeout(postedScaleTimer);
    window.removeEventListener('message', onMessage);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onResize);
    closeDiagramLightbox();
  }

  window.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', onResize);
}
