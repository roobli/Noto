/**
 * The interactive hand-drawn table scene for the guide's Tables chapter.
 *
 * Uses the exact same table operations for both the looping demonstration
 * scripts and the live "Try it here" sandbox, where the user's own currently
 * bound shortcuts (including any rebinds from Settings or the guide) drive
 * the drawn table directly.
 */
import { useEffect, useId, useRef, useState } from 'react';
import type { MenuCommandV1 } from '../../shared/settings/v1/contracts';
import { chordOfEvent, displayChord } from '../../shared/shortcuts/chord';
import { chordFor, type ShortcutKeys } from '../../shared/shortcuts/bindings';
import { KeycapStrip } from './KeycapStrip';
import { penArrowPaths, penLine, penStroke, seeded, hashKey } from './pen';
import type { SceneId } from './entries';

export type TableSceneId = Extract<
  SceneId,
  | 'table-enter' | 'table-tab' | 'table-arrows' | 'table-insert'
  | 'table-row-below' | 'table-row-delete' | 'table-row-move'
  | 'table-col-move' | 'table-col-add' | 'table-leave' | 'table-join' | 'table-tools'
>;

export const TABLE_SCENE_IDS: ReadonlySet<SceneId> = new Set<TableSceneId>([
  'table-enter', 'table-tab', 'table-arrows', 'table-insert',
  'table-row-below', 'table-row-delete', 'table-row-move',
  'table-col-move', 'table-col-add', 'table-leave', 'table-join', 'table-tools',
]);

interface TableCol {
  readonly id: string;
  readonly w: number;
  readonly head: string;
}

interface TableRow {
  readonly id: string;
  head?: boolean;
  readonly cells: Record<string, string>;
  entering?: boolean;
  lifted?: boolean;
  struck?: boolean;
}

interface CaretState {
  row: string;
  col?: string;
  off: number;
  select?: boolean;
}

interface TableModel {
  cols: TableCol[];
  rows: TableRow[];
  after: { text: string; flying?: { x: number; y: number } } | null;
  line: { text: string; fresh: boolean } | null;
  caret: CaretState;
  arrow?: { x1: number; y1: number; mx: number; my: number; x2: number; y2: number };
  toolbar?: boolean;
  alignRight?: boolean;
  nudgeId?: string;
}

const X0 = 16;
const Y0 = 22;
const RH = 34;
const PAD = 8;

const BASE_COLS: readonly TableCol[] = [
  { id: 'id', w: 66, head: '编号' },
  { id: 'issue', w: 170, head: '问题' },
  { id: 'state', w: 86, head: '状态' },
];

const BASE_ROWS: readonly (readonly [string, string, string])[] = [
  ['M-5', '注册接口无频率限制', '已修'],
  ['M-6', '无一次性邮箱拦截', '进行中'],
  ['M-7', '邀请码可被枚举', '待排期'],
];

let uid = 0;

function freshModel(opts: { after?: string | null; caret?: CaretState; toolbar?: boolean } = {}): TableModel {
  const afterText = opts.after === undefined ? '下一步：补上拦截名单' : opts.after;
  return {
    cols: BASE_COLS.map((c) => ({ ...c })),
    rows: [
      { id: 'h', head: true, cells: Object.fromEntries(BASE_COLS.map((c) => [c.id, c.head])) },
      ...BASE_ROWS.map((cells, index) => ({
        id: `r${index}`,
        cells: { id: cells[0], issue: cells[1], state: cells[2] },
      })),
    ],
    after: afterText === null ? null : { text: afterText },
    line: null,
    caret: opts.caret ? { select: false, ...opts.caret } : { row: 'r0', col: 'issue', off: Infinity, select: false },
    toolbar: opts.toolbar,
  };
}

const rowIndex = (m: TableModel, id: string) => m.rows.findIndex((r) => r.id === id);
const colIndex = (m: TableModel, id: string | undefined) => (id ? m.cols.findIndex((c) => c.id === id) : -1);
const inTable = (m: TableModel) => rowIndex(m, m.caret.row) >= 0;
const tableWidth = (m: TableModel) => m.cols.reduce((sum, c) => sum + c.w, 0);
const colX = (m: TableModel, id: string) => {
  let x = X0;
  for (const col of m.cols) {
    if (col.id === id) return x;
    x += col.w;
  }
  return x;
};
const belowY = (m: TableModel) => Y0 + m.rows.length * RH + 26;

function textAt(m: TableModel): string {
  const { row, col } = m.caret;
  if (row === 'after') return m.after?.text ?? '';
  if (row === 'line') return m.line?.text ?? '';
  const found = m.rows[rowIndex(m, row)];
  return found && col ? found.cells[col] ?? '' : '';
}

/** Rough monospaced + CJK advance width for caret placement without DOM measurement races. */
function measureAdvance(text: string): number {
  let width = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    const wide = (code >= 0x3000 && code <= 0x9fff) || (code >= 0xff00 && code <= 0xffef);
    width += wide ? 13 : 7.2;
  }
  return width;
}

function caretXY(m: TableModel): { x: number; y: number } {
  const { row, col, off } = m.caret;
  const full = textAt(m);
  const clamped = Math.min(off, full.length);
  const dx = measureAdvance(full.slice(0, clamped));
  if (row === 'after' || row === 'line') return { x: X0 + PAD + dx + 1, y: belowY(m) };
  const rIdx = Math.max(0, rowIndex(m, row));
  const cId = col ?? m.cols[0]!.id;
  return { x: colX(m, cId) + PAD + dx + 1, y: Y0 + rIdx * RH + 21 };
}

function cloneModel(m: TableModel): TableModel {
  return {
    cols: m.cols.map((c) => ({ ...c })),
    rows: m.rows.map((r) => ({ ...r, cells: { ...r.cells } })),
    after: m.after ? { ...m.after, flying: m.after.flying ? { ...m.after.flying } : undefined } : null,
    line: m.line ? { ...m.line } : null,
    caret: { ...m.caret },
    arrow: m.arrow ? { ...m.arrow } : undefined,
    toolbar: m.toolbar,
    alignRight: m.alignRight,
    nudgeId: m.nudgeId,
  };
}

/* Shared table operations: drive both the scripted scenes and "Try it here". */
const tableOps = {
  below(m: TableModel): string {
    if (m.after) {
      m.caret = { row: 'after', off: 0, select: false };
      return 'out';
    }
    m.line = m.line ?? { text: '', fresh: true };
    m.caret = { row: 'line', off: Infinity, select: false };
    return 'line';
  },
  enter(m: TableModel): string | null {
    if (!inTable(m)) return null;
    const i = rowIndex(m, m.caret.row);
    if (i + 1 < m.rows.length) {
      m.caret = { row: m.rows[i + 1]!.id, col: m.caret.col, off: Infinity, select: true };
      return 'down';
    }
    const from = caretXY(m);
    const res = tableOps.below(m);
    const to = caretXY(m);
    const gap = to.y - 17;
    m.arrow = { x1: from.x + 3, y1: from.y + 3, mx: from.x + 3, my: gap, x2: to.x + 8, y2: gap };
    return res;
  },
  tab(m: TableModel, dir: 1 | -1): string | null {
    if (!inTable(m)) return null;
    let i = rowIndex(m, m.caret.row);
    let j = colIndex(m, m.caret.col) + dir;
    if (j >= m.cols.length) {
      if (i + 1 >= m.rows.length) return tableOps.rowBelow(m) ? 'grow' : null;
      i += 1;
      j = 0;
    }
    if (j < 0) {
      if (i === 0) return null;
      i -= 1;
      j = m.cols.length - 1;
    }
    m.caret = { row: m.rows[i]!.id, col: m.cols[j]!.id, off: Infinity, select: true };
    return 'cell';
  },
  vertical(m: TableModel, dir: 1 | -1): string | null {
    if (!inTable(m)) {
      if (dir > 0) return null;
      const last = m.rows[m.rows.length - 1]!;
      m.caret = { row: last.id, col: m.cols[m.cols.length - 1]!.id, off: 0, select: false };
      return 'up';
    }
    const i = rowIndex(m, m.caret.row) + dir;
    if (i < 0) return null;
    if (i >= m.rows.length) return tableOps.below(m);
    m.caret = { row: m.rows[i]!.id, col: m.caret.col, off: 0, select: false };
    return 'cell';
  },
  rowBelow(m: TableModel): string | null {
    if (!inTable(m)) return null;
    const i = rowIndex(m, m.caret.row);
    const row: TableRow = {
      id: `n${++uid}`,
      cells: Object.fromEntries(m.cols.map((c) => [c.id, ''])),
      entering: true,
    };
    m.rows.splice(i + 1, 0, row);
    m.caret = { row: row.id, col: m.cols[0]!.id, off: 0, select: false };
    return 'row';
  },
  rowDelete(m: TableModel): string | null {
    if (!inTable(m) || m.rows.length <= 1) return null;
    const i = rowIndex(m, m.caret.row);
    m.rows.splice(i, 1);
    if (i === 0) m.rows[0]!.head = true;
    const landing = i < m.rows.length ? i : i - 1;
    m.caret = { row: m.rows[landing]!.id, col: m.cols[0]!.id, off: 0, select: false };
    return 'gone';
  },
  rowMove(m: TableModel, dir: 1 | -1): string | null {
    if (!inTable(m)) return null;
    const i = rowIndex(m, m.caret.row);
    const k = i + dir;
    if (i === 0 || k < 1 || k >= m.rows.length) {
      m.nudgeId = m.rows[i]?.id;
      return 'stuck';
    }
    [m.rows[i], m.rows[k]] = [m.rows[k]!, m.rows[i]!];
    return 'moved';
  },
  colMove(m: TableModel, dir: 1 | -1): string | null {
    if (!inTable(m)) return null;
    const j = colIndex(m, m.caret.col);
    const k = j + dir;
    if (k < 0 || k >= m.cols.length) return 'stuck';
    [m.cols[j], m.cols[k]] = [m.cols[k]!, m.cols[j]!];
    return 'moved';
  },
  colAdd(m: TableModel): string | null {
    if (!inTable(m) || m.cols.length >= 4) return null;
    const j = colIndex(m, m.caret.col);
    const col: TableCol = { id: `c${++uid}`, w: 62, head: '' };
    m.cols.splice(j + 1, 0, col);
    for (const row of m.rows) row.cells[col.id] = '';
    m.caret = { row: m.caret.row, col: col.id, off: 0, select: false };
    return 'col';
  },
  join(m: TableModel): string | null {
    if (m.caret.row !== 'after' || m.caret.off !== 0 || !m.after) return null;
    const last = m.rows[m.rows.length - 1]!;
    const col = m.cols[m.cols.length - 1]!;
    const off = (last.cells[col.id] ?? '').length;
    last.cells[col.id] = (last.cells[col.id] ?? '') + m.after.text;
    m.after = null;
    m.caret = { row: last.id, col: col.id, off, select: false };
    return 'joined';
  },
  type(m: TableModel, text: string): void {
    const c = m.caret;
    const current = textAt(m);
    const off = Math.min(c.off, current.length);
    const next = c.select ? text : current.slice(0, off) + text + current.slice(off);
    const nextOff = c.select ? text.length : off + text.length;
    if (c.row === 'after' && m.after) m.after.text = next;
    else if (c.row === 'line' && m.line) { m.line.text = next; m.line.fresh = false; }
    else if (c.col) {
      const row = m.rows[rowIndex(m, c.row)];
      if (row) row.cells[c.col] = next;
    }
    m.caret = { ...c, off: nextOff, select: false };
  },
  erase(m: TableModel): string | null {
    const c = m.caret;
    if (c.row === 'after' && c.off === 0) return tableOps.join(m);
    const current = textAt(m);
    const off = Math.min(c.off, current.length);
    if (!c.select && off === 0) return null;
    const next = c.select ? '' : current.slice(0, off - 1) + current.slice(off);
    if (c.row === 'after' && m.after) m.after.text = next;
    else if (c.row === 'line' && m.line) m.line.text = next;
    else if (c.col) {
      const row = m.rows[rowIndex(m, c.row)];
      if (row) row.cells[c.col] = next;
    }
    m.caret = { ...c, off: c.select ? 0 : off - 1, select: false };
    return 'erased';
  },
};

interface TableSceneProps {
  readonly scene: TableSceneId;
  readonly mac: boolean;
  readonly commands: readonly MenuCommandV1[];
  readonly keys: ShortcutKeys;
  readonly disabled: readonly string[];
  readonly replayKey: number;
}

const CANCELLED = Symbol('cancelled');

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function TableScene({ scene, mac, commands, keys, disabled, replayKey }: TableSceneProps) {
  const uidPrefix = useId().replace(/:/g, '');
  const hatchId = `guide-hatch-${uidPrefix}`;
  const hatchQuietId = `guide-hatch-q-${uidPrefix}`;
  const [model, setModel] = useState<TableModel>(() => initialFor(scene));
  const [caption, setCaption] = useState('');
  const [keyLabel, setKeyLabel] = useState('');
  const [keyOff, setKeyOff] = useState(false);
  const [pressed, setPressed] = useState(0);
  const [practising, setPractising] = useState(false);
  const [practiceLabel, setPracticeLabel] = useState('');
  const svgRef = useRef<SVGSVGElement>(null);
  const keyFlashTimer = useRef<number | undefined>(undefined);
  const modelRef = useRef<TableModel>(model);
  modelRef.current = model;

  useEffect(() => () => { window.clearTimeout(keyFlashTimer.current); }, []);

  const byId = (id: string) => commands.find((c) => c.id === id);
  const liveChord = (id: string): { chord: string | null; label: string; off: boolean } => {
    const cmd = byId(id);
    const chord = cmd ? chordFor(cmd, keys) : null;
    return {
      chord,
      label: chord ? displayChord(chord, mac) : '',
      off: chord !== null && disabled.includes(chord),
    };
  };

  useEffect(() => {
    if (practising) return;
    let alive = true;
    const reduced = prefersReducedMotion();
    const wait = (ms: number) => new Promise<void>((resolve, reject) => {
      window.setTimeout(() => (alive ? resolve() : reject(CANCELLED)), ms);
    });
    const commit = (m: TableModel) => {
      modelRef.current = m;
      setModel(cloneModel(m));
    };
    const pressCap = async (label: string, off: boolean) => {
      setKeyLabel(label);
      setKeyOff(off);
      setPressed(0);
      if (!label || off) { await wait(reduced ? 300 : 280); return; }
      const count = mac ? 4 : label.split('+').length;
      for (let i = 1; i <= count; i += 1) {
        setPressed(i);
        await wait(reduced ? 0 : 65);
      }
      await wait(reduced ? 180 : 240);
      setPressed(0);
    };
    const typeChars = async (m: TableModel, text: string) => {
      for (const ch of text) {
        tableOps.type(m, ch);
        commit(m);
        await wait(reduced ? 0 : 85);
      }
    };

    const runOnce = async () => {
      const m = initialFor(scene);
      commit(m);
      setPressed(0);
      setKeyOff(false);

      if (scene === 'table-enter') {
        const ret = displayChord('Enter', mac);
        setKeyLabel(ret);
        setCaption('Enter moves down the column and selects the cell’s words.');
        await wait(650);
        await pressCap(ret, false);
        m.arrow = undefined;
        tableOps.enter(m);
        commit(m);
        setCaption('Typing replaces the selected words.');
        await wait(450);
        await typeChars(m, '拦截一次性邮箱');
        await wait(650);
        await pressCap(ret, false);
        tableOps.enter(m);
        commit(m);
        setCaption('Down once more, to the last row.');
        await wait(750);
        await pressCap(ret, false);
        tableOps.enter(m);
        commit(m);
        setCaption('From the last row, Enter leaves the table for the line after it.');
        await wait(1400);
      } else if (scene === 'table-tab') {
        const tab = displayChord('Tab', mac);
        setKeyLabel(tab);
        setCaption('Tab steps across cells, selecting each cell’s words.');
        await wait(650);
        await pressCap(tab, false);
        tableOps.tab(m, 1);
        commit(m);
        await wait(550);
        await pressCap(tab, false);
        tableOps.tab(m, 1);
        commit(m);
        setCaption('From the last cell, Tab appends an empty row.');
        await wait(600);
        await pressCap(tab, false);
        tableOps.tab(m, 1);
        commit(m);
        await wait(300);
        await typeChars(m, 'M-8');
        setCaption('And lands in its first cell ready to type.');
        await wait(1200);
      } else if (scene === 'table-arrows') {
        const down = displayChord('ArrowDown', mac);
        const up = displayChord('ArrowUp', mac);
        setKeyLabel(down);
        setCaption('Down moves straight down the same column.');
        await wait(650);
        await pressCap(down, false);
        tableOps.vertical(m, 1);
        commit(m);
        await wait(550);
        await pressCap(down, false);
        tableOps.vertical(m, 1);
        commit(m);
        setCaption('Up walks back up the same column.');
        await wait(650);
        await pressCap(up, false);
        tableOps.vertical(m, -1);
        commit(m);
        await wait(1100);
      } else if (scene === 'table-insert') {
        const k = liveChord('table-insert');
        setKeyLabel(k.label);
        setKeyOff(k.off);
        setCaption('Insert Table opens the size picker and draws a new table.');
        m.rows = m.rows.slice(0, 1);
        commit(m);
        await wait(600);
        await pressCap(k.label, k.off);
        const full = freshModel();
        full.rows.forEach((r, idx) => { if (idx > 0) r.entering = true; });
        commit(full);
        setCaption('Two rows and three columns by default, ready to fill.');
        await wait(1400);
      } else if (scene === 'table-row-below') {
        const k = liveChord('table-row-below');
        setKeyLabel(k.label);
        setKeyOff(k.off);
        setCaption('Inserts an empty row under the caret’s.');
        await wait(650);
        await pressCap(k.label, k.off);
        tableOps.rowBelow(m);
        commit(m);
        setCaption('The caret lands in its first cell.');
        await wait(350);
        await typeChars(m, 'D-1');
        await wait(1200);
      } else if (scene === 'table-row-delete') {
        const k = liveChord('table-row-delete');
        setKeyLabel(k.label);
        setKeyOff(k.off);
        setCaption('Strikes out the current row and removes it.');
        await wait(650);
        await pressCap(k.label, k.off);
        const target = m.rows[rowIndex(m, m.caret.row)];
        if (target) target.struck = true;
        commit(m);
        await wait(reduced ? 250 : 500);
        tableOps.rowDelete(m);
        commit(m);
        setCaption('The caret starts the row that took its place.');
        await wait(450);
        await typeChars(m, '✓ ');
        await wait(1200);
      } else if (scene === 'table-row-move') {
        const up = liveChord('table-row-up');
        const down = liveChord('table-row-down');
        setKeyLabel(up.label || displayChord('Alt+ArrowUp', mac));
        setKeyOff(up.off);
        setCaption('The row lifts and swaps past its neighbour.');
        await wait(650);
        for (const [dir, keyInfo, text] of [
          [-1, up, 'Up past M-6'],
          [-1, up, 'Up past M-5'],
          [-1, up, 'The header stays on top'],
          [1, down, 'And back down'],
        ] as const) {
          const fallback = dir < 0 ? displayChord('Alt+ArrowUp', mac) : displayChord('Alt+ArrowDown', mac);
          await pressCap(keyInfo.label || fallback, keyInfo.off);
          const cur = m.rows[rowIndex(m, m.caret.row)];
          if (cur) cur.lifted = true;
          commit(m);
          await wait(reduced ? 0 : 150);
          tableOps.rowMove(m, dir);
          setCaption(text);
          commit(m);
          await wait(reduced ? 300 : 420);
          if (cur) cur.lifted = false;
          m.nudgeId = undefined;
          commit(m);
          await wait(550);
        }
      } else if (scene === 'table-col-move') {
        const left = liveChord('move-column-left');
        const right = liveChord('move-column-right');
        setKeyLabel(left.label);
        setKeyOff(left.off);
        setCaption('Moves the column left, header and cells together.');
        await wait(650);
        await pressCap(left.label, left.off);
        tableOps.colMove(m, -1);
        commit(m);
        await wait(700);
        await pressCap(left.label, left.off);
        tableOps.colMove(m, -1);
        commit(m);
        setCaption('And back to the right.');
        await wait(700);
        await pressCap(right.label, right.off);
        tableOps.colMove(m, 1);
        commit(m);
        await wait(1100);
      } else if (scene === 'table-col-add') {
        const k = liveChord('table-column-after');
        setKeyLabel(k.label);
        setKeyOff(k.off);
        setCaption(k.label ? 'Adds an empty column to the right.' : 'No key yet: click Add a key to bind one, or use the menu.');
        await wait(650);
        await pressCap(k.label, k.off);
        tableOps.colAdd(m);
        commit(m);
        await wait(350);
        await typeChars(m, '负责人');
        await wait(1200);
      } else if (scene === 'table-leave') {
        const down = displayChord('ArrowDown', mac);
        setKeyLabel(down);
        setCaption('Down from the last row of a table at the end of the note.');
        await wait(650);
        await pressCap(down, false);
        tableOps.vertical(m, 1);
        commit(m);
        setCaption('Opens a line below. An empty last line is never saved.');
        await wait(700);
        await typeChars(m, '下一步');
        await wait(1200);
      } else if (scene === 'table-join') {
        const back = displayChord('Backspace', mac);
        setKeyLabel(back);
        setCaption('Backspace at the start of the line right after a table.');
        await wait(650);
        await pressCap(back, false);
        const last = m.rows[m.rows.length - 1]!;
        const col = m.cols[m.cols.length - 1]!;
        const targetX = colX(m, col.id) + PAD + measureAdvance(last.cells[col.id] ?? '');
        const targetY = Y0 + (m.rows.length - 1) * RH + 21;
        const gap = belowY(m) - 18;
        m.arrow = { x1: X0 + PAD + 2, y1: gap, mx: targetX + 6, my: gap, x2: targetX + 6, y2: targetY + 6 };
        commit(m);
        await wait(reduced ? 150 : 420);
        if (m.after) m.after.flying = { x: targetX, y: targetY };
        commit(m);
        await wait(reduced ? 0 : 380);
        tableOps.join(m);
        setCaption('Joins the line into the last cell instead of deleting the table.');
        commit(m);
        await wait(1400);
      } else if (scene === 'table-tools') {
        setKeyLabel('');
        setCaption('The table toolbar floats above while the caret is inside.');
        await wait(650);
        m.alignRight = true;
        setCaption('Align a column left, centre or right, add a row or column, or prettify.');
        commit(m);
        await wait(1100);
        tableOps.rowBelow(m);
        commit(m);
        await wait(1200);
      }
    };

    void (async () => {
      try {
        await runOnce();
        while (!reduced && alive) {
          await wait(1300);
          await runOnce();
        }
      } catch (err) {
        if (err !== CANCELLED) throw err;
      }
    })();

    return () => { alive = false; };
  }, [scene, mac, commands, keys, disabled, practising, replayKey]);

  const startPractice = () => {
    const fresh = initialFor(scene);
    modelRef.current = fresh;
    setModel(fresh);
    setPractising(true);
    setPracticeLabel('Your turn: your current table shortcuts work here. Esc stops.');
    setKeyLabel('');
    setPressed(0);
    // Focus after React updates tabIndex from -1 to 0.
    window.requestAnimationFrame(() => svgRef.current?.focus());
  };

  const stopPractice = () => {
    setPractising(false);
    setPracticeLabel('');
  };

  const onPracticeKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (!practising || event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      stopPractice();
      return;
    }
    // Only drive the drawn table when focus is inside the SVG itself (not on the Stop button).
    if (event.target !== svgRef.current) return;
    const chord = chordOfEvent(event.nativeEvent, mac);
    if (!chord) return;
    const m = cloneModel(modelRef.current);
    m.arrow = undefined;
    m.nudgeId = undefined;

    const matchCmd = (id: string): boolean => {
      const cmd = byId(id);
      const current = cmd ? chordFor(cmd, keys) : null;
      return current === chord && !disabled.includes(chord);
    };

    let handled = false;
    let label = displayChord(chord, mac);
    let note = '';

    if (matchCmd('table-row-below')) {
      handled = tableOps.rowBelow(m) !== null;
      note = `${label} · Add Row Below`;
    } else if (matchCmd('table-row-delete')) {
      handled = tableOps.rowDelete(m) !== null;
      note = `${label} · Delete Row`;
    } else if (matchCmd('table-row-up') || (!mac && matchCmd('move-up'))) {
      handled = tableOps.rowMove(m, -1) !== null;
      note = `${label} · Move Row Up`;
    } else if (matchCmd('table-row-down') || (!mac && matchCmd('move-down'))) {
      handled = tableOps.rowMove(m, 1) !== null;
      note = `${label} · Move Row Down`;
    } else if (matchCmd('move-column-left')) {
      handled = tableOps.colMove(m, -1) !== null;
      note = `${label} · Move Column Left`;
    } else if (matchCmd('move-column-right')) {
      handled = tableOps.colMove(m, 1) !== null;
      note = `${label} · Move Column Right`;
    } else if (matchCmd('table-column-after')) {
      handled = tableOps.colAdd(m) !== null;
      note = `${label} · Add Column After`;
    } else if (chord === 'Enter') {
      handled = tableOps.enter(m) !== null;
      note = `${label} · Enter`;
    } else if (chord === 'Tab') {
      handled = tableOps.tab(m, 1) !== null;
      note = `${label} · Tab`;
    } else if (chord === 'Shift+Tab') {
      handled = tableOps.tab(m, -1) !== null;
      note = `${label} · Shift+Tab`;
    } else if (chord === 'ArrowDown') {
      handled = tableOps.vertical(m, 1) !== null;
      note = `${label} · Down`;
    } else if (chord === 'ArrowUp') {
      handled = tableOps.vertical(m, -1) !== null;
      note = `${label} · Up`;
    } else if (chord === 'Backspace') {
      handled = tableOps.erase(m) !== null;
      note = `${label} · Backspace`;
    } else if (event.key.length === 1 && !event.metaKey && !event.ctrlKey) {
      tableOps.type(m, event.key);
      handled = true;
      label = '';
    }

    if (!handled) return;
    event.preventDefault();
    event.stopPropagation();
    modelRef.current = m;
    setModel(m);
    if (label) {
      setKeyLabel(label);
      setKeyOff(false);
      setPressed(4);
      window.clearTimeout(keyFlashTimer.current);
      keyFlashTimer.current = window.setTimeout(() => setPressed(0), 180);
    }
    if (note) setPracticeLabel(note);
  };

  const width = tableWidth(model);
  const caret = caretXY(model);
  const viewHeight = Math.max(210, belowY(model) + 36);
  const viewWidth = Math.max(365, X0 + width + 20);
  const arrowPaths = model.arrow
    ? penArrowPaths(model.arrow.x1, model.arrow.y1, model.arrow.mx, model.arrow.my, model.arrow.x2, model.arrow.y2)
    : null;

  return (
    <div
      className={`guide-table-scene${practising ? ' is-practising' : ''}`}
      data-testid="guide-table-scene"
      onKeyDown={onPracticeKeyDown}
    >
      <svg
        ref={svgRef}
        className="guide-sketch-svg"
        viewBox={`0 0 ${viewWidth} ${viewHeight}`}
        role="img"
        aria-label={practising ? 'Practice table. Press table shortcuts; Escape stops.' : 'Animated table diagram'}
        tabIndex={practising ? 0 : -1}
        onPointerDown={() => { if (practising) svgRef.current?.focus(); }}
      >
        <defs>
          <pattern id={hatchId} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(-38)">
            <line className="guide-hatch-line" x1="0" y1="0" x2="0" y2="5" />
          </pattern>
          <pattern id={hatchQuietId} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(-38)">
            <line className="guide-hatch-line is-quiet" x1="0" y1="0" x2="0" y2="4" />
          </pattern>
        </defs>

        {model.toolbar && (
          <g className="guide-toolbar-sketch" transform={`translate(${X0} 2)`}>
            {penLine(0, 14, 150, 14, 'tb-b', 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
            <text className="guide-sketch-label" x={6} y={11}>⫤  ≡  ⫣   +Row  +Col  ×Table</text>
          </g>
        )}

        {model.rows.map((row, index) => {
          const y = Y0 + index * RH;
          const strikeD = penStroke(X0 + 4, RH / 2 + 1, X0 + width - 6, RH / 2 - 1, seeded(hashKey(row.id)), 1.3);
          const topPaths = row.head ? penLine(X0, 0, X0 + width, 0, `top:${width}`, 'is-head') : [];
          const bottomPaths = penLine(X0, RH, X0 + width, RH, `${row.id}:${width}`, row.head ? 'is-head' : 'is-quiet');
          return (
            <g
              key={row.id}
              className={`guide-table-row${row.head ? ' is-head' : ''}${row.lifted ? ' is-lifted' : ''}${row.struck ? ' is-struck' : ''}${row.entering ? ' is-fade-in' : ''}${model.nudgeId === row.id ? ' is-nudge' : ''}`}
              style={{ transform: `translate(0px, ${y}px)` }}
            >
              <rect className="guide-lift-shadow" x={X0 + 4} y={5} width={width} height={RH} fill={`url(#${hatchQuietId})`} />
              <g className="guide-row-body">
                <rect className="guide-row-face" x={X0} y={1} width={width} height={RH - 1} />
                {topPaths.map((p, i) => <path key={`t${i}`} d={p.d} className={p.cls} />)}
                {bottomPaths.map((p, i) => <path key={`b${i}`} d={p.d} className={p.cls} />)}
                {model.cols.map((col, colIdx) => {
                  const text = row.cells[col.id] ?? '';
                  const selected = model.caret.row === row.id && model.caret.col === col.id && model.caret.select && text !== '';
                  const alignEnd = model.alignRight && colIdx === model.cols.length - 1;
                  return (
                    <g
                      key={col.id}
                      className={`guide-table-cell${selected ? ' is-selected' : ''}`}
                      style={{ transform: `translate(${colX(model, col.id)}px, 0px)` }}
                    >
                      <rect className="guide-cell-hatch" x={3} y={5} width={col.w - 6} height={RH - 10} fill={`url(#${hatchId})`} />
                      <text
                        className="guide-cell-text"
                        x={alignEnd ? col.w - PAD : PAD}
                        y={21}
                        textAnchor={alignEnd ? 'end' : 'start'}
                      >
                        {text}
                      </text>
                    </g>
                  );
                })}
                <path className="guide-strike" d={strikeD} />
              </g>
            </g>
          );
        })}

        {model.after && (
          <g
            className="guide-after-line"
            style={{
              transform: model.after.flying
                ? `translate(${model.after.flying.x}px, ${model.after.flying.y}px)`
                : `translate(${X0 + PAD}px, ${belowY(model)}px)`,
            }}
          >
            <text className="guide-cell-text" x={0} y={0}>{model.after.text}</text>
          </g>
        )}

        {model.line && (
          <g className="guide-new-line is-fade-in" style={{ transform: `translate(${X0 + PAD}px, ${belowY(model)}px)` }}>
            {model.line.fresh && penLine(0, 7, 230, 7, 'newline', 'is-quiet is-dashed').map((p, i) => (
              <path key={i} d={p.d} className={p.cls} />
            ))}
            <text className="guide-cell-text" x={0} y={0}>{model.line.text}</text>
            {model.line.fresh && (
              <text className="guide-sketch-label" x={0} y={22}>a new line · not saved until you type</text>
            )}
          </g>
        )}

        {arrowPaths && (
          <g className="guide-arrow-group">
            <path className="guide-pen is-accent guide-arrow" d={arrowPaths.shaft} />
            <path className="guide-pen is-accent guide-arrow" d={arrowPaths.head} />
          </g>
        )}

        <g className="guide-caret-move" style={{ transform: `translate(${caret.x}px, ${caret.y}px)` }}>
          <line className="guide-caret" x1={0} y1={-13} x2={0} y2={4} />
        </g>
      </svg>

      <div className="guide-stage-meta">
        {(keyLabel || scene === 'table-col-add') && (
          <KeycapStrip label={keyLabel} mac={mac} pressed={pressed} off={keyOff} />
        )}
        <p className="guide-stage-caption" aria-live={practising ? 'polite' : 'off'}>{practising ? practiceLabel : caption}</p>
        <div className="guide-stage-controls">
          <button
            type="button"
            className={practising ? 'guide-stage-btn is-active' : 'guide-stage-btn'}
            data-testid="guide-try-table"
            aria-pressed={practising}
            onClick={() => (practising ? stopPractice() : startPractice())}
          >
            {practising ? 'Stop trying' : 'Try it here'}
          </button>
        </div>
      </div>
    </div>
  );
}

function initialFor(scene: TableSceneId): TableModel {
  switch (scene) {
    case 'table-tab':
      return freshModel({ caret: { row: 'r2', col: 'id', off: Infinity } });
    case 'table-arrows':
      return freshModel({ caret: { row: 'r0', col: 'state', off: 0 } });
    case 'table-row-delete':
      return freshModel({ caret: { row: 'r1', col: 'issue', off: 4 } });
    case 'table-row-move':
      return freshModel({ caret: { row: 'r2', col: 'issue', off: Infinity } });
    case 'table-col-move':
      return freshModel({ caret: { row: 'r1', col: 'state', off: Infinity } });
    case 'table-col-add':
      return freshModel({ caret: { row: 'r1', col: 'issue', off: Infinity } });
    case 'table-leave':
      return freshModel({ after: null, caret: { row: 'r2', col: 'state', off: Infinity } });
    case 'table-join':
      return freshModel({ after: '（本周）', caret: { row: 'after', off: 0 } });
    case 'table-tools':
      return freshModel({ caret: { row: 'r0', col: 'state', off: 0 }, toolbar: true });
    default:
      return freshModel({ caret: { row: 'r0', col: 'issue', off: Infinity } });
  }
}
