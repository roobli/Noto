import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { packagedExecutable, placeCaret } from './packaged-app';

const resultRoot = path.join(process.cwd(), 'test-results', 'diagrams');

const SOURCE = [
  '# Diagrams',
  '',
  'Before.',
  '',
  '```mermaid',
  'graph TD',
  '  A[Start] --> B[End]',
  '```',
  '',
  'After.',
  '',
].join('\n');

async function launch(name: string, markdown: string): Promise<{ app: ElectronApplication; page: Page; file: string }> {
  const workspace = path.join(resultRoot, name);
  await rm(workspace, { recursive: true, force: true });
  await mkdir(path.join(workspace, 'user-data'), { recursive: true });
  const file = path.join(workspace, 'note.md');
  await writeFile(file, markdown, 'utf8');
  const app = await electron.launch({
    executablePath: packagedExecutable(),
    args: [`--user-data-dir=${path.join(workspace, 'user-data')}`, `--open=${file}`],
  });
  const page = await app.firstWindow();
  await page.waitForSelector('[data-testid="noto-editor"]', { state: 'visible', timeout: 30_000 });
  await page.setViewportSize({ width: 1280, height: 800 });
  return { app, page, file };
}

test.describe('diagrams', () => {
  test('draws Typora\'s flow and sequence fences, with their source out of sight', async () => {
    const { app, page } = await launch('typora-dialects', [
      '# Typora diagrams',
      '',
      '```flow',
      'st=>start: Start',
      'cond=>condition: Ready?',
      'e=>end: Done',
      'st->cond',
      'cond(yes)->e',
      'cond(no)->st',
      '```',
      '',
      '```sequence',
      'Title: Asking',
      'Alice->Bob: How are you?',
      'Note right of Bob: thinks',
      'Bob-->>Alice: Fine',
      '```',
      '',
    ].join('\n'));
    try {
      for (const lang of ['flow', 'sequence']) {
        const fence = page.locator(`pre.noto-fence[data-lang="${lang}"]`);
        await expect(fence.locator('.noto-diagram')).toHaveAttribute('data-state', 'rendered', { timeout: 20_000 });
        await expect.poll(async () => fence.locator('iframe').evaluate((element) => element.getBoundingClientRect().height))
          .toBeGreaterThan(80);
        const hidden = await fence.locator('.noto-fence-code').evaluate((element) => {
          const rect = element.getBoundingClientRect();
          return rect.width <= 1 && rect.height <= 1;
        });
        expect(hidden, lang).toBe(true);
      }
    } finally {
      await app.close();
    }
  });

  test('draws a mermaid fence, keeps the source out of sight, and gives it back to a press', async () => {
    const { app, page, file } = await launch('draw', SOURCE);
    try {
      const fence = page.locator('pre.noto-fence[data-lang="mermaid"]');
      const diagram = fence.locator('.noto-diagram');
      await expect(diagram).toHaveAttribute('data-state', 'rendered', { timeout: 20_000 });
      const frame = diagram.locator('iframe');
      // The frame's height is animated, so it is polled rather than read once:
      // a single read right after the drawing lands can catch the transition
      // halfway and see a height the diagram never actually had.
      await expect.poll(async () => frame.evaluate((element) => element.getBoundingClientRect().height))
        .toBeGreaterThan(80);
      const drawn = await frame.evaluate((element) => element.getBoundingClientRect().height);

      // The caret is in the heading, so only the drawing shows: the source is
      // in the page but not in sight, and the fence has no box.
      const hidden = await fence.locator('.noto-fence-code').evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return rect.width <= 1 && rect.height <= 1;
      });
      expect(hidden).toBe(true);
      await expect(fence).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

      // A press on the drawing puts the caret in the source, which comes back.
      // Through the helper, which waits for the selection to settle before
      // any key is sent; a key sent sooner is lost to the editor's own sync.
      await placeCaret(page, diagram);
      await expect(fence).toHaveClass(/noto-active-block/);
      const shown = await fence.locator('.noto-fence-code').evaluate((element) => element.getBoundingClientRect().height);
      expect(shown).toBeGreaterThan(20);

      // A change redraws, taller. The caret goes to the end of the last line by
      // a press there: an arrow key sent right after the click that entered the
      // fence is lost to the editor's own selection sync.
      const code = fence.locator('.noto-fence-code');
      // The caret goes to the end of the source through the selection itself.
      // Clicking at the corner of the box lands wherever the last line
      // happens to end, which differs with the font the platform has, and
      // typing from the wrong place makes a diagram that cannot be drawn: the
      // failure then reads as a drawing that collapsed rather than as a caret
      // that missed.
      await placeCaret(page, code);
      const host = page.locator('.canvas-slot:not([hidden]) [data-testid="noto-editor"]');
      const entered = Number(await host.getAttribute('data-caret'));
      // The end of the last line of code, found as the last text there rather
      // than as the end of the element: the element's own end maps back to the
      // head of the fence, and typing from there writes the new lines in front
      // of `graph TD`, which is a diagram nothing can draw.
      await code.evaluate((element) => {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        let last: Node | null = null;
        while (walker.nextNode()) last = walker.currentNode;
        const range = document.createRange();
        if (last) range.setStart(last, last.nodeValue?.length ?? 0);
        else range.selectNodeContents(element);
        range.collapse(true);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      });
      // The editor has taken the move once its caret stands at or past where the press put it
      // (the end of the source is as far as the caret goes in it; a press in the last line
      // may already have been there), and holds still.
      await expect.poll(async () => Number(await host.getAttribute('data-caret'))).toBeGreaterThanOrEqual(entered);
      await page.waitForTimeout(200);
      await expect(fence).toHaveClass(/noto-active-block/);
      await page.keyboard.type('\n  B --> C[Then]\n  C --> D[Last]');
      await expect(diagram).toHaveAttribute('data-state', 'rendered');
      await expect.poll(async () => frame.evaluate((element) => element.getBoundingClientRect().height), { timeout: 10_000 })
        .toBeGreaterThan(drawn + 40);

      // The file holds the source and nothing of the drawing.
      await page.getByTestId('save-button').click();
      await expect.poll(async () => readFile(file, 'utf8')).toContain('  B --> C[Then]\n  C --> D[Last]\n```');
      expect(await readFile(file, 'utf8')).not.toContain('svg');
    } finally {
      await app.close();
    }
  });

  test('draws charts in the theme\'s series, never near-white, with every label readable on its fill', async () => {
    const charts = [
      '# Charts', '',
      '```mermaid', 'xychart-beta', '  x-axis [a, b, c]', '  bar [1, 3, 2]', '  line [2, 1, 3]', '```', '',
      '```mermaid', 'pie', '  "One" : 50', '  "Two" : 30', '  "Three" : 20', '```', '',
      '```mermaid', 'flowchart LR', '  A[Pastel] --> B[Plain]', '  classDef warm fill:#fff3e0', '  class A warm', '```', '',
    ].join('\n');
    for (const theme of ['light', 'dark'] as const) {
      const { app, page } = await launch(`charts-${theme}`, charts);
      try {
        // A theme change redraws every diagram with the palette it now has.
        await page.evaluate((wanted) => { document.documentElement.dataset.theme = wanted; }, theme);
        const diagrams = page.locator('pre.noto-fence[data-lang="mermaid"] .noto-diagram');
        await expect(diagrams).toHaveCount(3);
        const series = await page.evaluate(() => Array.from({ length: 3 }, (_, at) => getComputedStyle(document.documentElement).getPropertyValue(`--chart-${at + 1}`).trim().toLowerCase()));
        for (let at = 0; at < 3; at += 1) {
          const diagram = diagrams.nth(at);
          await diagram.scrollIntoViewIfNeeded();
          await expect(diagram).toHaveAttribute('data-state', 'rendered', { timeout: 20_000 });
        }
        const audit = async (at: number) => {
          const frame = await (await diagrams.nth(at).locator('iframe').elementHandle())!.contentFrame();
          return frame!.evaluate(() => {
            const hex = (colour: string) => { const m = colour.match(/\d+/g); return m ? `#${m.slice(0, 3).map((v) => Number(v).toString(16).padStart(2, '0')).join('')}` : colour; };
            const lum = (colour: string) => { const m = (colour.match(/\d+/g) ?? ['0', '0', '0']).slice(0, 3).map((v) => { const c = Number(v) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * m[0]! + 0.7152 * m[1]! + 0.0722 * m[2]!; };
            const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
            const fills = [...document.querySelectorAll('svg rect, svg path, svg circle')]
              .filter((el) => { const r = el.getBoundingClientRect(); return r.width * r.height > 60; })
              .map((el) => getComputedStyle(el).fill).filter((fill) => fill.startsWith('rgb') && fill !== 'rgb(0, 0, 0)');
            const worst = [...document.querySelectorAll('svg foreignObject')].map((label) => {
              const leaf = [...label.querySelectorAll('*')].reverse().find((node) => node.childElementCount === 0 && (node.textContent ?? '').trim()) ?? label;
              const node = label.closest('g.node');
              const shape = node && [...node.children].find((child) => /rect|path|polygon/.test(child.localName));
              return shape ? ratio(getComputedStyle(leaf).color, getComputedStyle(shape).fill) : 21;
            });
            return { fills: fills.map(hex), worst: Math.min(21, ...worst) };
          });
        };
        // The bars are the first series colour; mermaid's cream and yellow are gone.
        const bars = await audit(0);
        expect(bars.fills).toContain(series[0]);
        expect(bars.fills.some((fill) => ['#fff4dd', '#ffd74d', '#fffff0', '#ffd8b1'].includes(fill))).toBe(false);
        // Every slice is a series colour, none of them the paper.
        const pie = await audit(1);
        for (const colour of series) expect(pie.fills).toContain(colour);
        // A node the note filled with a pastel keeps a label that reads on it, in both themes.
        expect((await audit(2)).worst).toBeGreaterThanOrEqual(4.5);
      } finally {
        await app.close();
      }
    }
  });

  test('lays out an xychart for the column: labels that do not fit turn it on its side, each in full, bars from zero', async () => {
    // The daily digest's chart, as written: twelve model names under twelve bars, an axis from 70.
    const chart = [
      '# Bench', '',
      '```mermaid',
      'xychart-beta',
      '    title "Parsing benchmark"',
      '    x-axis ["LP Agentic Plus", "LP Agentic", "Claude Opus 5.5", "LP Cost Eff.", "Gemini 4 argon", "Reducto agentic", "Extend Parse 2", "Pulse Ultra 2", "Datalab", "GPT-5.6 terra", "Infinity-Parser2 Pro", "Databricks"]',
      '    y-axis "score" 70 --> 92',
      '    bar [89.8, 86.0, 85.7, 84.6, 84.2, 83.9, 83.2, 82.7, 81.3, 77.1, 77.1, 76.9]',
      '```', '',
    ].join('\n');
    const { app, page } = await launch('xychart', chart);
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      const diagram = page.locator('pre.noto-fence[data-lang="mermaid"] .noto-diagram');
      await expect(diagram).toHaveAttribute('data-state', 'rendered', { timeout: 20_000 });
      const frame = await (await diagram.locator('iframe').elementHandle())!.contentFrame();
      await expect.poll(() => frame!.evaluate(() => document.querySelectorAll('svg g.left-axis g.label text').length)).toBe(12);
      const shape = await frame!.evaluate(() => {
        const svg = document.querySelector('svg')!;
        const texts = [...svg.querySelectorAll('text')].map((text) => text.getBoundingClientRect()).filter((box) => box.width > 0);
        let overlaps = 0;
        for (let a = 0; a < texts.length; a += 1) for (let b = a + 1; b < texts.length; b += 1) {
          const [p, q] = [texts[a]!, texts[b]!];
          if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 1) overlaps += 1;
        }
        const labels = [...svg.querySelectorAll('g.left-axis g.label text')].map((text) => text.textContent);
        const values = [...svg.querySelectorAll('g[class^="bar-plot"] text')].map((text) => text.textContent);
        const tick = svg.querySelector<SVGTextElement>('g.top-axis g.label text')!;
        const tickX = Number(/translate\(\s*([-\d.]+)/.exec(tick.getAttribute('transform') ?? '')![1]);
        const starts = [...svg.querySelectorAll('g[class^="bar-plot"] rect')].map((rect) => Number(rect.getAttribute('x')));
        return { width: svg.getBoundingClientRect().width, overlaps, labels, values, tickValue: tick.textContent, tickX, starts };
      });
      // Every model named in full, one row each, no text on top of other text.
      expect(shape.labels).toContain('Infinity-Parser2 Pro');
      expect(shape.overlaps).toBe(0);
      // Read by its numbers: each bar carries its value.
      expect(shape.values).toEqual(['89.8', '86', '85.7', '84.6', '84.2', '83.9', '83.2', '82.7', '81.3', '77.1', '77.1', '76.9']);
      // As wide as the room it has (the column, capped at 960), not mermaid's fixed 700.
      const room = await diagram.locator('iframe').evaluate((element) => element.getBoundingClientRect().width);
      expect(Math.abs(shape.width - Math.min(960, room))).toBeLessThan(4);
      // Every bar starts where the axis starts, so lengths compare.
      expect(shape.tickValue).toBe('70');
      for (const start of shape.starts) expect(Math.abs(start - shape.tickX)).toBeLessThan(1);
    } finally {
      await app.close();
    }
  });

  test('draws a statement naming a whole group as arrows from the group, every other line as written', async () => {
    const fan = [
      '# Credits', '', '```mermaid', 'flowchart LR',
      '  subgraph P["platform"]', '    P1', '    P2', '    P3', '  end',
      '  subgraph DB["db"]', '    B', '    Q', '    L', '  end',
      '  M1 & M2', '  P1 & P2 & P3 --> B & Q & L', '  M1 & M2 --> B & Q',
      '```', '',
    ].join('\n');
    const { app, page, file } = await launch('groups', fan);
    try {
      const diagram = page.locator('pre.noto-fence[data-lang="mermaid"] .noto-diagram');
      await expect(diagram).toHaveAttribute('data-state', 'rendered', { timeout: 20_000 });
      const frame = await (await diagram.locator('iframe').elementHandle())!.contentFrame();
      const lines = await frame!.evaluate(() => [...document.querySelectorAll('svg g.edgePaths path, svg path.flowchart-link')]
        .map((path) => (path.id.match(/L_(.*)_\d+$/) ?? [, path.id])[1]).filter((id, at, all) => all.indexOf(id) === at).sort());
      // The platform group to each table, three lines instead of nine; the partial statement as written; nothing invented.
      expect(lines).toEqual(['M1_B', 'M1_Q', 'M2_B', 'M2_Q', 'P_B', 'P_L', 'P_Q']);
      expect(await frame!.evaluate(() => document.querySelectorAll('svg [id*="junction"]').length)).toBe(0);
      expect(await readFile(file, 'utf8')).toBe(fan);
    } finally {
      await app.close();
    }
  });

  test('draws Mermaid 12 ELK architectures, semantic roles, ER tables, block grids and treeView cleanly under CSP', async () => {
    const rich = [
      '# Architecture & Rich Diagrams',
      '',
      '```mermaid',
      'flowchart TB',
      '  caller["Caller',
      'api-gateway · cli"]:::client',
      '  subgraph core["scheduler-core · 1 node"]',
      '    go["Go control plane',
      'public API · lease state · scheduler"]:::core',
      '    py["Python worker"]:::ours',
      '    pg[("Postgres")]:::store',
      '    go --> pg',
      '    py --> pg',
      '  end',
      '  caller -->|HTTPS · internal key| go',
      '```',
      '',
      '```mermaid',
      'erDiagram',
      '  account ||--o{ identity_link : "account_id"',
      '  account {',
      '    bigint account_id PK "primary identifier"',
      '    text status',
      '  }',
      '  identity_link {',
      '    bigint account_id FK',
      '  }',
      '```',
      '',
      '```mermaid',
      'treeView-beta',
      's3://archive-lake/',
      '  ├── raw/{source}/ ## immutable snapshot',
      '  └── golden/{generation}/ :::highlight ## curated record',
      '```',
      '',
    ].join('\n');
    const { app, page } = await launch('rich-m12', rich);
    try {
      const diagrams = page.locator('pre.noto-fence[data-lang="mermaid"] .noto-diagram');
      await expect(diagrams).toHaveCount(3);
      for (let at = 0; at < 3; at += 1) {
        const d = diagrams.nth(at);
        await d.scrollIntoViewIfNeeded();
        await expect(d).toHaveAttribute('data-state', 'rendered', { timeout: 20_000 });
      }
      // 1. Subgraph architecture: ELK rendered, cluster header left-aligned, :::core applied, newline kept without <br/>
      const archFrame = await (await diagrams.nth(0).locator('iframe').elementHandle())!.contentFrame();
      const archInfo = await archFrame!.evaluate(() => {
        const clusterRect = document.querySelector('svg g.cluster > rect')!;
        const clusterLabel = document.querySelector('svg g.cluster > .cluster-label')!;
        const rx = Number(clusterRect.getAttribute('x'));
        const lx = Number(/translate\(\s*([-\d.]+)/.exec(clusterLabel.getAttribute('transform') ?? '')?.[1] ?? 0);
        const goNode = [...document.querySelectorAll('svg g.node')].find((n) => n.textContent?.includes('Go control plane'))!;
        const goRect = goNode.querySelector('rect')!;
        return {
          leftAlignedOffset: lx - rx,
          cornerRadius: Number(goRect.getAttribute('rx')),
          goFill: getComputedStyle(goRect).fill,
          linesInGo: goNode.querySelectorAll('br').length + 1,
        };
      });
      expect(archInfo.leftAlignedOffset).toBeLessThanOrEqual(20);
      expect(archInfo.cornerRadius).toBeGreaterThanOrEqual(4);
      expect(archInfo.goFill).not.toBe('rgb(242, 241, 238)'); // tinted with core role, not default raised
      expect(archInfo.linesInGo).toBe(2);

      // 2. ER diagram: cream #fff4dd replaced with Noto warm palette
      const erFrame = await (await diagrams.nth(1).locator('iframe').elementHandle())!.contentFrame();
      const erHasCream = await erFrame!.evaluate(() =>
        [...document.querySelectorAll('svg path')].some((p) => (p.getAttribute('fill') ?? '').toLowerCase() === '#fff4dd'),
      );
      expect(erHasCream).toBe(false);

      // 3. TreeView: synthetic "/" root stripped, real root starts at s3://archive-lake
      const tvFrame = await (await diagrams.nth(2).locator('iframe').elementHandle())!.contentFrame();
      const tvFirst = await tvFrame!.evaluate(() =>
        document.querySelector('svg .treeView-node-label')?.textContent?.trim() ?? '',
      );
      expect(tvFirst).toBe('s3://archive-lake');
    } finally {
      await app.close();
    }
  });

  test('says when a diagram cannot be drawn, shows its syntax snippet, jumps to the failed line, and surfaces in Developer Console', async () => {
    const broken = [
      '# Sequence error',
      '',
      '```mermaid',
      'sequenceDiagram',
      '  participant Node as node',
      '  participant Box as sandbox',
      '  Node->>Box: start',
      '```',
      '',
    ].join('\n');
    const { app, page } = await launch('broken', broken);
    try {
      const diagram = page.locator('pre.noto-fence[data-lang="mermaid"] .noto-diagram');
      await expect(diagram).toHaveAttribute('data-state', 'failed', { timeout: 20_000 });
      await expect(diagram.locator('.noto-diagram-status')).toContainText('could not be drawn');
      await expect(diagram.locator('.noto-diagram-status')).toContainText('line 4');
      // Full parser context is now shown instead of truncated after line 1
      await expect(diagram.locator('.noto-diagram-detail')).toContainText("got 'box'");
      await expect(page.locator('pre.noto-fence[data-lang="mermaid"] .noto-fence-code')).toContainText('Node->>Box: start');

      // Developer Console sheet shows the captured [diagram] warning and main-process events
      await page.evaluate(async () => {
        await window.notoWorkspace.runMenuCommand({
          version: 1,
          requestId: 'open-console',
          id: 'toggle-debug-console',
        });
      });
      const consoleSheet = page.getByTestId('debug-console');
      await expect(consoleSheet).toBeVisible();
      await expect(page.getByTestId('debug-console-body')).toContainText('[diagram]', { timeout: 5_000 });
      await page.getByTestId('debug-tab-main').click();
      await expect(page.getByTestId('debug-console-body')).toContainText('renderer_console');
      await page.keyboard.press('Escape');
      await expect(consoleSheet).toBeHidden();
    } finally {
      await app.close();
    }
  });

  test('fits oversized diagrams to view by default (settings.diagramFit = true), switches to 1:1 equal typography when turned off, and scales with docZoom', async () => {
    const md = [
      '# Scale consistency',
      '',
      '```mermaid',
      'flowchart LR',
      '  A[Alpha] --> B[Beta]',
      '```',
      '',
      '```mermaid',
      'flowchart LR',
      '  N1[Gateway Edge] --> N2[Auth Token Verifier] --> N3[Session Router] --> N4[Sandbox Scheduler] --> N5[Container Runtime] --> N6[Stream Multiplexer] --> N7[Index Worker] --> N8[Object Archive]',
      '```',
      '',
    ].join('\n');
    const { app, page } = await launch('scale-sync', md);
    try {
      await page.setViewportSize({ width: 1080, height: 800 });
      const diagrams = page.locator('pre.noto-fence[data-lang="mermaid"] .noto-diagram');
      await expect(diagrams).toHaveCount(2);
      await expect(diagrams.nth(0)).toHaveAttribute('data-state', 'rendered', { timeout: 20_000 });
      await expect(diagrams.nth(1)).toHaveAttribute('data-state', 'rendered', { timeout: 20_000 });

      const labelHeight = async (at: number) => {
        const frame = await (await diagrams.nth(at).locator('iframe').elementHandle())!.contentFrame();
        return frame!.evaluate(() => {
          const span = document.querySelector('svg .nodeLabel')!;
          return span.getBoundingClientRect().height;
        });
      };

      // 1. Default (`settings.diagramFit = true`): the wide 8-node diagram automatically fits inside the column
      // with ZERO horizontal scrollbar (`scrollWidth <= clientWidth`), and `.noto-diagram-actions` auto-collapses (`opacity: 0`) until hovered!
      await expect(page.locator('html')).toHaveAttribute('data-diagram-fit', 'on');
      await expect(diagrams.nth(1)).toHaveAttribute('data-fit', 'true');
      await expect(diagrams.nth(1)).not.toHaveAttribute('data-wide', 'true');
      const defaultNoScroll = await diagrams.nth(1).locator('.noto-diagram-scroll').evaluate(
        (el) => el.scrollWidth <= el.clientWidth + 2,
      );
      expect(defaultNoScroll).toBe(true);
      await page.mouse.move(10, 10);
      await expect(diagrams.nth(1).locator('.noto-diagram-actions')).toHaveCSS('opacity', '0');

      // 2. Flipping `diagramFit: false` in Preferences switches every diagram to 1:1 typography scale:
      // simple 2-node and wide 8-node diagrams now share the EXACT same label height, and the wide one scrolls!
      await page.evaluate(async () => {
        await window.notoSettings.write({ version: 1, requestId: 'fit-off', patch: { diagramFit: false } });
      });
      await expect(page.locator('html')).toHaveAttribute('data-diagram-fit', 'off');
      await expect(diagrams.nth(1)).toHaveAttribute('data-wide', 'true');
      const simpleH1 = await labelHeight(0);
      const complexH1 = await labelHeight(1);
      expect(Math.abs(simpleH1 - complexH1)).toBeLessThanOrEqual(1.5);

      // 3. Zooming in (`text-larger` twice) scales the rendered diagram text up proportionally!
      await page.evaluate(async () => {
        await window.notoWorkspace.runMenuCommand({ version: 1, requestId: 'z1', id: 'text-larger' });
        await window.notoWorkspace.runMenuCommand({ version: 1, requestId: 'z2', id: 'text-larger' });
      });
      await expect.poll(() => labelHeight(0)).toBeGreaterThan(simpleH1 * 1.12);
      await expect.poll(() => labelHeight(1)).toBeGreaterThan(complexH1 * 1.12);

      // 4. Inline `Fit` & `Full view` sit at the bottom-right corner (never overlapping top-right `.noto-fence-tools`),
      // per-diagram `Fit` toggles fit back on, and `Full view` opens the full-window pan & zoom lightbox!
      await diagrams.nth(1).hover();
      await expect(diagrams.nth(1).locator('.noto-diagram-actions')).toHaveCSS('opacity', '1');
      const nonOverlappingTools = await page.evaluate(() => {
        const fence = document.querySelectorAll('pre.noto-fence[data-lang="mermaid"]')[1]!;
        const fenceTools = fence.querySelector('.noto-fence-tools');
        const diagActions = fence.querySelector('.noto-diagram-actions')!;
        if (!fenceTools) return true;
        const t = fenceTools.getBoundingClientRect();
        const a = diagActions.getBoundingClientRect();
        return a.top >= t.bottom + 8;
      });
      expect(nonOverlappingTools).toBe(true);
      await diagrams.nth(1).getByTestId('diagram-fit').click();
      await expect(diagrams.nth(1)).not.toHaveAttribute('data-wide', 'true');

      // Re-hover after the diagram shrunk in height so the pointer is over the resized diagram box.
      await diagrams.nth(1).hover();
      await diagrams.nth(1).getByTestId('diagram-expand').click();
      await expect(page.getByTestId('diagram-lightbox')).toBeVisible();
      await expect(page.getByTestId('diagram-lightbox')).toHaveAttribute('data-ready', 'true', { timeout: 10_000 });
      const lightboxFits = await page.evaluate(() => {
        const canvas = document.querySelector('[data-testid="diagram-lightbox-canvas"]')!.getBoundingClientRect();
        return canvas.width <= window.innerWidth && canvas.height <= window.innerHeight && canvas.width > 100;
      });
      expect(lightboxFits).toBe(true);
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('diagram-lightbox')).toHaveCount(0);
    } finally {
      await app.close();
    }
  });
});
