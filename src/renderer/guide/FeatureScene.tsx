/**
 * Hand-drawn page and miniature-window scenes for every non-table feature.
 *
 * Each scene renders one compact ink-drawn diagram (a sketched page for
 * editing features, or a sketched Noto window for navigation, rail, Quick
 * Open, Note Info and tree operations) cycling through 2 to 3 clean states
 * so the user sees what a shortcut actually moves or reveals. Under
 * prefers-reduced-motion it settles on the final state directly.
 */
import { useEffect, useId, useState } from 'react';
import type { SceneId } from './entries';
import { KeycapStrip } from './KeycapStrip';
import { penArrowPaths, penBox, penLine } from './pen';

export interface FeatureSceneProps {
  readonly scene: SceneId;
  readonly mac: boolean;
  readonly keyLabel: string;
  readonly keyOff: boolean;
  readonly replayKey: number;
}

interface SketchStep {
  readonly note: string;
  readonly pressKey?: boolean;
}

const STEPS: Partial<Record<SceneId, readonly SketchStep[]>> = {
  'page-move-block': [
    { note: 'The caret sits in the paragraph you want to reorder.' },
    { note: 'Press Move Up: the block lifts and swaps past its neighbour.', pressKey: true },
    { note: 'The caret moves with it; works on list items and code lines too.' },
  ],
  'page-headings': [
    { note: 'A plain paragraph in the page.' },
    { note: 'Promote to Heading 2 on its key.', pressKey: true },
    { note: 'Step heading levels up or down without retyping # marks.', pressKey: true },
  ],
  'page-block-source': [
    { note: 'Rendered block in the editor.' },
    { note: 'Toggle Block Source reveals just this block’s raw Markdown.', pressKey: true },
    { note: 'Press again to render it back while leaving the rest untouched.', pressKey: true },
  ],
  'page-select': [
    { note: 'Caret inside a styled phrase.' },
    { note: 'Select Styled Scope grabs the whole bold span at once.', pressKey: true },
    { note: 'Word, Line and All follow the same stepwise rhythm.' },
  ],
  'page-marks': [
    { note: 'Selected words in a sentence.' },
    { note: 'Apply bold, highlight, inline code or maths on Typora’s keys.', pressKey: true },
    { note: 'Clear Format strips marks cleanly back to plain text.' },
  ],
  'page-code-tab': [
    { note: 'Selected lines inside a code fence.' },
    { note: 'Tab indents every line using the block’s own 2-space, 4-space or tab step.', pressKey: true },
    { note: 'Shift+Tab pulls them back cleanly.', pressKey: true },
  ],
  'page-blocks': [
    { note: 'Start from an empty line or existing paragraph.' },
    { note: 'Turn it into a quote, code fence, math block or checklist.', pressKey: true },
    { note: 'Toggle a task checkbox from anywhere on its line.' },
  ],
  'page-wiki-link': [
    { note: 'Type [[ anywhere in the note or inside a table cell.' },
    { note: 'Noto offers matching notes from the vault; press Enter to insert.', pressKey: true },
    { note: 'In tables, [[target|label]] stays inside one cell.' },
  ],
  'page-width': [
    { note: 'Default reading column centred in the window.' },
    { note: 'Wider expands the column — and steps sheets through four widths.', pressKey: true },
    { note: 'Narrower brings the line length back for comfortable prose.', pressKey: true },
  ],
  'page-zoom': [
    { note: 'Note at your configured font size.' },
    { note: 'Zoom In scales prose cleanly; Zoom Out shrinks it; Actual Size resets.', pressKey: true },
  ],
  'page-focus': [
    { note: 'All paragraphs shown at full ink.' },
    { note: 'Focus Mode quiets every block except the one you are writing.', pressKey: true },
    { note: 'Typewriter Mode holds your active line near the vertical centre.' },
  ],
  'page-source-mode': [
    { note: 'Live WYSIWYG page.' },
    { note: 'Source Code Mode switches the whole note to its exact Markdown file.', pressKey: true },
  ],
  'page-smart-undo': [
    { note: 'Typing -- converts into a dash.' },
    { note: 'One Backspace right after restores the literal -- you typed.', pressKey: true },
  ],
  'page-image-resize': [
    { note: 'Hover a picture to reveal its corner handle.' },
    { note: 'Drag to resize; Noto writes Typora-compatible zoom into Markdown.', pressKey: true },
  ],
  'page-blank-lines': [
    { note: 'Press Enter twice to leave an intentional blank line.' },
    { note: 'Each blank line stays in the file; untouched blocks save byte for byte.', pressKey: true },
  ],
  'page-math': [
    { note: '$8,000 - $50,000 and M-1~M-6、D-1~D-5 stay plain text.' },
    { note: '$x^2$ and H~2~O render as maths and subscript.', pressKey: true },
  ],
  'win-quick-open': [
    { note: 'Quick Open floats over the page without disturbing the rail.' },
    { note: 'Type words in any order; Tab cycles Names, Folders and Content.', pressKey: true },
    { note: 'Press Enter to jump straight there.' },
  ],
  'win-quick-preview': [
    { note: 'Quick Open shows the live rendered preview beside the list.' },
    { note: 'Press Alt+E to flip the preview to line-numbered source.', pressKey: true },
    { note: 'Alt+[ and Alt+] step the split divider cleanly.', pressKey: true },
  ],
  'win-palette': [
    { note: 'Command Palette searches every menu command by name or menu.' },
    { note: 'Shows each command’s live shortcut, including keys you moved.', pressKey: true },
  ],
  'win-rail': [
    { note: 'Files stays open in the left rail.' },
    { note: 'Switch to Outline or Changes on its key.', pressKey: true },
    { note: 'Press the same key again to step straight back to Files.', pressKey: true },
  ],
  'win-quick-outline': [
    { note: 'Go to Heading floats over the page while the rail stays on Files.' },
    { note: 'Opens on the current section with ancestor breadcrumbs; type to filter.', pressKey: true },
  ],
  'win-note-info': [
    { note: 'Note Info slides in on the right beside the page.' },
    { note: 'Timeline of commits and reads across History, Properties, Related and Activity.', pressKey: true },
  ],
  'win-history': [
    { note: 'Every commit that touched the note, across renames.' },
    { note: 'Step commits with [ and ], inspect the diff, or restore as one undoable edit.', pressKey: true },
  ],
  'win-memory': [
    { note: 'Related notes, unlinked mentions and Ask the vault sit beside the note.' },
    { note: 'Review queue lets you accept or reject agent proposals and link mentions with Y / N / S.', pressKey: true },
  ],
  'win-find': [
    { note: 'Find bar opens at the top of the note.' },
    { note: 'Enter, Find Next and Find Previous step through highlighted matches.', pressKey: true },
  ],
  'win-search': [
    { note: 'Find in Notes searches the entire vault in the left rail.' },
    { note: 'Matches stay open beside your note while you read and jump between files.', pressKey: true },
  ],
  'win-trail': [
    { note: 'Status-bar trail marks track where you have been.' },
    { note: 'Back and Forward — or a two-finger trackpad swipe — step along the trail.', pressKey: true },
  ],
  'win-tags': [
    { note: 'Browse Tags lists tags by frequency on the left and their notes on the right.' },
    { note: 'Right arrow enters the notes column; Left arrow returns to tags.', pressKey: true },
  ],
  'win-tree-focus': [
    { note: 'A deep vault in a narrow rail.' },
    { note: 'Option+Click focuses one folder as the rail’s temporary root.', pressKey: true },
    { note: 'Escape climbs back out to the full vault.' },
  ],
  'win-tree-collapse': [
    { note: 'Many expanded folders clutter the file tree.' },
    { note: 'Collapse Other Folders folds everything except the branch holding this note.', pressKey: true },
  ],
  'win-tree-drag': [
    { note: 'Select one or more rows and drag onto a folder.' },
    { note: 'Every inbound wiki link across the vault is rewritten automatically.', pressKey: true },
  ],
  'win-files': [
    { note: 'Create, open, save and switch tabs from the keyboard.' },
    { note: 'Closed notes reopen right back at the paragraph you were reading.', pressKey: true },
  ],
};

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function stepsFor(scene: SceneId, mac: boolean): readonly SketchStep[] {
  const altKey = mac ? '⌥' : 'Alt+';
  if (scene === 'win-quick-preview') {
    return [
      { note: 'Quick Open shows the live rendered preview beside the list.' },
      { note: `Press ${altKey}E to flip the preview to line-numbered source.`, pressKey: true },
      { note: `${altKey}[ and ${altKey}] step the split divider cleanly.`, pressKey: true },
    ];
  }
  if (scene === 'win-tree-focus') {
    return [
      { note: 'A deep vault in a narrow rail.' },
      { note: `${mac ? 'Option' : 'Alt'}+Click focuses one folder as the rail’s temporary root.`, pressKey: true },
      { note: 'Escape climbs back out to the full vault.' },
    ];
  }
  return STEPS[scene] ?? [{ note: 'Press the key to trigger this command.', pressKey: true }];
}

export function FeatureScene({ scene, mac, keyLabel, keyOff, replayKey }: FeatureSceneProps) {
  const uidPrefix = useId().replace(/:/g, '');
  const hatchId = `guide-hatch-f-${uidPrefix}`;
  const hatchQuietId = `guide-hatch-fq-${uidPrefix}`;
  const steps = stepsFor(scene, mac);
  const reduced = prefersReducedMotion();
  const [stepIndex, setStepIndex] = useState(reduced ? steps.length - 1 : 0);
  const [pressed, setPressed] = useState(0);

  useEffect(() => {
    const isReduced = prefersReducedMotion();
    if (isReduced) {
      setStepIndex(steps.length - 1);
      setPressed(0);
      return;
    }
    let alive = true;
    let index = 0;
    setStepIndex(0);
    setPressed(0);

    const timers: number[] = [];
    const schedule = (fn: () => void, ms: number) => {
      const id = window.setTimeout(() => { if (alive) fn(); }, ms);
      timers.push(id);
    };

    const tick = () => {
      const next = (index + 1) % steps.length;
      const step = steps[next]!;
      if (step.pressKey && keyLabel && !keyOff) {
        setPressed(4);
        schedule(() => {
          setPressed(0);
          index = next;
          setStepIndex(index);
          schedule(tick, next === steps.length - 1 ? 1800 : 1300);
        }, 240);
      } else {
        index = next;
        setStepIndex(index);
        schedule(tick, next === steps.length - 1 ? 1800 : 1200);
      }
    };

    schedule(tick, 950);
    return () => {
      alive = false;
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [scene, steps.length, keyLabel, keyOff, replayKey]);

  const currentStep = steps[Math.min(stepIndex, steps.length - 1)]!;
  const active = stepIndex > 0;
  const final = stepIndex >= steps.length - 1;

  return (
    <div className="guide-feature-scene" data-testid="guide-feature-scene" data-scene={scene}>
      <svg className="guide-sketch-svg" viewBox="0 0 360 198" role="img" aria-label="Animated diagram">
        <defs>
          <pattern id={hatchId} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(-38)">
            <line className="guide-hatch-line" x1="0" y1="0" x2="0" y2="5" />
          </pattern>
          <pattern id={hatchQuietId} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(-38)">
            <line className="guide-hatch-line is-quiet" x1="0" y1="0" x2="0" y2="4" />
          </pattern>
        </defs>
        {scene.startsWith('win-')
          ? renderWindowScene(scene, stepIndex, active, final, hatchId)
          : renderPageScene(scene, stepIndex, active, final, hatchId, hatchQuietId)}
      </svg>

      <div className="guide-stage-meta">
        {keyLabel && <KeycapStrip label={keyLabel} mac={mac} pressed={pressed} off={keyOff} />}
        <p className="guide-stage-caption">{currentStep.note}</p>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------- page scenes */

function PageFrame({ width = 276, x = 42 }: { width?: number; x?: number }) {
  return (
    <g>
      <rect className="guide-row-face" x={x} y={10} width={width} height={176} rx={4} />
      {penBox(x, 10, width, 176, `pg:${x}:${width}`, 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
    </g>
  );
}

function renderPageScene(
  scene: SceneId,
  step: number,
  active: boolean,
  final: boolean,
  hatchId: string,
  hatchQuietId: string,
) {
  const fillHatch = `url(#${hatchId})`;
  const fillQuiet = `url(#${hatchQuietId})`;
  switch (scene) {
    case 'page-move-block': {
      const yA = active ? 88 : 42;
      const yB = active ? 42 : 88;
      return (
        <g>
          <PageFrame />
          <g className="guide-anim" style={{ transform: `translate(62px, ${yB}px)` }}>
            <rect className={active ? 'guide-row-face' : ''} x={0} y={0} width={236} height={34} rx={3} fill={fillQuiet} opacity={active ? 0.25 : 0} />
            {penBox(0, 0, 236, 34, 'mb-b', active ? 'is-accent' : 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
            <text className="guide-cell-text" x={10} y={22}>先修注册与邀请链路</text>
          </g>
          <g className="guide-anim" style={{ transform: `translate(62px, ${yA}px)` }}>
            {penBox(0, 0, 236, 34, 'mb-a', 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
            <text className="guide-cell-text" x={10} y={22}>背景与问题范围</text>
          </g>
          <g className="guide-anim" style={{ transform: 'translate(62px, 134px)' }}>
            {penBox(0, 0, 236, 30, 'mb-c', 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
            <text className="guide-sketch-label" x={10} y={20}>验证清单与回滚方案</text>
          </g>
          {active && (() => {
            const arr = penArrowPaths(34, 105, 18, 82, 34, 58);
            return <g><path className="guide-pen is-accent guide-arrow" d={arr.shaft} /><path className="guide-pen is-accent guide-arrow" d={arr.head} /></g>;
          })()}
        </g>
      );
    }

    case 'page-headings': {
      const size = step === 0 ? 14 : step === 1 ? 18 : 22;
      const prefix = step === 0 ? '¶' : step === 1 ? 'H2' : 'H1';
      return (
        <g>
          <PageFrame />
          <text className="guide-sketch-label is-accent" x={58} y={64}>{prefix}</text>
          <text className="guide-cell-text" x={86} y={65} style={{ fontSize: size, fontWeight: step > 0 ? 700 : 400 }}>
            数据侧修复计划
          </text>
          {step > 0 && penLine(58, 76, 300, 76, `hl:${step}`, 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
          <text className="guide-sketch-label" x={58} y={108}>按影响面排序，先修注册接口无频率限制，</text>
          <text className="guide-sketch-label" x={58} y={128}>再补齐一次性邮箱与邀请码防护。</text>
        </g>
      );
    }

    case 'page-block-source': {
      const raw = step === 1;
      return (
        <g>
          <PageFrame />
          <text className="guide-sketch-label" x={60} y={40}>接口复盘</text>
          <g style={{ transform: 'translate(58px, 56px)' }}>
            {raw && (
              <>
                <rect x={0} y={0} width={244} height={58} rx={3} fill={fillQuiet} opacity={0.35} />
                {penBox(0, 0, 244, 58, 'bs-box', 'is-accent').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
                <text className="guide-sketch-label is-accent" x={198} y={14}>Source</text>
                <text className="guide-mono-text" x={10} y={32}>{'**重要**：参见 [[排查记录|12-07]]'}</text>
                <text className="guide-mono-text" x={10} y={49}>{'耗时 ==12ms==，误差 $x^2$'}</text>
              </>
            )}
            {!raw && (
              <>
                {penLine(0, 56, 244, 56, 'bs-r', 'is-quiet is-dashed').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
                <text className="guide-cell-text" x={6} y={28}><tspan fontWeight="700">重要</tspan>：参见 <tspan fill="var(--accent)">12-07</tspan></text>
                <text className="guide-cell-text" x={6} y={48}>耗时 12ms，误差 x²</text>
              </>
            )}
          </g>
          <text className="guide-sketch-label" x={60} y={146}>下方段落保持正常渲染不受影响。</text>
        </g>
      );
    }

    case 'page-select': {
      const hatchX = step === 0 ? 152 : step === 1 ? 114 : 60;
      const hatchW = step === 0 ? 0 : step === 1 ? 94 : 234;
      return (
        <g>
          <PageFrame />
          <text className="guide-sketch-label" x={60} y={54}>Scope selection</text>
          {hatchW > 0 && <rect x={hatchX} y={76} width={hatchW} height={24} rx={2} fill={fillHatch} />}
          <text className="guide-cell-text" x={62} y={93}>重点关注 <tspan fontWeight="700">一次性邮箱拦截</tspan> 方案。</text>
          <line className="guide-caret" x1={152} y1={79} x2={152} y2={97} />
          <text className="guide-sketch-label" x={62} y={136}>{step === 0 ? 'Caret inside bold phrase' : step === 1 ? 'Whole styled span selected' : 'Whole line selected'}</text>
        </g>
      );
    }

    case 'page-marks': {
      return (
        <g>
          <PageFrame />
          <text className="guide-sketch-label" x={60} y={48}>Inline marks</text>
          {step === 1 && <rect x={118} y={66} width={78} height={22} rx={2} fill={fillHatch} />}
          <text className="guide-cell-text" x={60} y={82}>
            标记 <tspan fontWeight={step === 1 ? '700' : '400'}>核心结论</tspan> 与 <tspan className="guide-mono-text">rate_limit</tspan>
          </text>
          {penLine(118, 86, 196, 86, 'mk-u', step === 1 ? 'is-accent' : 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} opacity={step === 1 ? 1 : 0} />)}
          <text className="guide-sketch-label" x={60} y={128}>Strong · Emphasis · Code · Highlight · Math · Clear</text>
        </g>
      );
    }

    case 'page-code-tab': {
      const indent = step === 1 ? 24 : 0;
      return (
        <g>
          <PageFrame />
          {penBox(58, 34, 244, 126, 'cb', 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
          <text className="guide-sketch-label" x={66} y={50}>ts · 2 spaces</text>
          <rect x={64} y={60} width={232} height={46} fill={fillHatch} opacity={step === 1 ? 0.5 : 0.25} />
          <text className="guide-mono-text" x={70} y={76}>1  if (ready) {'{'}</text>
          <text className="guide-mono-text guide-anim" x={70 + indent} y={96}>2  runCheck();</text>
          <text className="guide-mono-text guide-anim" x={70 + indent} y={116}>3  saveReport();</text>
          <text className="guide-mono-text" x={70} y={136}>4  {'}'}</text>
        </g>
      );
    }

    case 'page-blocks': {
      return (
        <g>
          <PageFrame />
          <g style={{ transform: 'translate(60px, 34px)' }}>
            {penLine(0, 0, 0, 32, 'bq', 'is-accent').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
            <text className="guide-sketch-label" x={12} y={20}>Quote block: keep markdown clean</text>
          </g>
          <g style={{ transform: 'translate(60px, 84px)' }}>
            {penBox(0, 0, 14, 14, 'ck1', active ? 'is-accent' : 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
            {active && <path className="guide-pen is-accent" d="M3 7 L6 11 L12 3" />}
            <text className="guide-cell-text" x={24} y={12} opacity={active ? 0.55 : 1}>补上邮箱域名黑名单</text>
          </g>
          <g style={{ transform: 'translate(60px, 114px)' }}>
            {penBox(0, 0, 14, 14, 'ck2', 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
            <text className="guide-cell-text" x={24} y={12}>压测注册限流</text>
          </g>
          {penLine(60, 152, 296, 152, 'hr', 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
        </g>
      );
    }

    case 'page-wiki-link': {
      return (
        <g>
          <PageFrame />
          <text className="guide-cell-text" x={60} y={58}>
            结合 <tspan fill="var(--accent)">{final ? '12-07 薅羊毛排查' : '[[排查'}</tspan>
          </text>
          {step === 1 && (
            <g style={{ transform: 'translate(92px, 70px)' }}>
              <rect className="guide-row-face" x={0} y={0} width={196} height={74} rx={4} />
              {penBox(0, 0, 196, 74, 'wl-pop', 'is-accent').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
              <rect x={4} y={6} width={188} height={24} fill={fillHatch} opacity={0.45} />
              <text className="guide-cell-text" x={10} y={22}>2026_12_07_薅羊毛排查</text>
              <text className="guide-sketch-label" x={10} y={48}>2026_12_05_异常访问复盘</text>
              <text className="guide-sketch-label" x={10} y={66}>00_索引</text>
            </g>
          )}
          {final && (
            <text className="guide-sketch-label" x={60} y={100}>Source saved cleanly: [[../2026_12_07_x|12-07 薅羊毛排查]]</text>
          )}
        </g>
      );
    }

    case 'page-width': {
      const colW = step === 1 ? 286 : step === 2 ? 176 : 230;
      const colX = (360 - colW) / 2;
      return (
        <g>
          <PageFrame x={colX} width={colW} />
          {penLine(colX + 18, 52, colX + colW - 18, 52, `pw1:${colW}`, 'is-head').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
          {penLine(colX + 18, 82, colX + colW - 28, 82, `pw2:${colW}`, 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
          {penLine(colX + 18, 106, colX + colW - 22, 106, `pw3:${colW}`, 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
          {penLine(colX + 18, 130, colX + colW - 44, 130, `pw4:${colW}`, 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
          <text className="guide-sketch-label is-accent" x={180} y={168} textAnchor="middle">
            {step === 1 ? 'Wider column' : step === 2 ? 'Narrower column' : 'Default column'}
          </text>
        </g>
      );
    }

    case 'page-zoom': {
      const size = active ? 20 : 14;
      return (
        <g>
          <PageFrame />
          <text className="guide-cell-text" x={62} y={76} style={{ fontSize: size }}>清晰的排版比例</text>
          <text className="guide-sketch-label" x={62} y={114} style={{ fontSize: active ? 14 : 11.5 }}>
            Zoom scales the note cleanly without distorting layout.
          </text>
          <text className="guide-sketch-label is-accent" x={274} y={168}>{active ? '125%' : '100%'}</text>
        </g>
      );
    }

    case 'page-focus': {
      return (
        <g>
          <PageFrame />
          <text className="guide-cell-text" x={60} y={54} opacity={active ? 0.28 : 1}>上一段背景说明，列出问题来源。</text>
          <text className="guide-cell-text" x={60} y={98} fontWeight="600">当前正在书写的段落保持清晰墨色。</text>
          <line className="guide-caret" x1={284} y1={84} x2={284} y2={102} />
          <text className="guide-cell-text" x={60} y={142} opacity={active ? 0.28 : 1}>下一段验收步骤与上线检查。</text>
        </g>
      );
    }

    case 'page-source-mode': {
      return (
        <g>
          <PageFrame />
          {!active ? (
            <>
              <text className="guide-cell-text" x={60} y={52} style={{ fontSize: 18, fontWeight: 700 }}>修复计划</text>
              <text className="guide-cell-text" x={60} y={86}>• 限流阈值设为 <tspan fontWeight="700">60/min</tspan></text>
              <text className="guide-cell-text" x={60} y={116}>• 透传真实 IP</text>
            </>
          ) : (
            <>
              <text className="guide-mono-text" x={58} y={50}>1  # 修复计划</text>
              <text className="guide-mono-text" x={58} y={78}>2</text>
              <text className="guide-mono-text" x={58} y={104}>3  - 限流阈值设为 **60/min**</text>
              <text className="guide-mono-text" x={58} y={130}>4  - 透传真实 IP</text>
            </>
          )}
        </g>
      );
    }

    case 'page-smart-undo': {
      return (
        <g>
          <PageFrame />
          <text className="guide-sketch-label" x={62} y={56}>Smart typography undo</text>
          <text className="guide-cell-text" x={62} y={102} style={{ fontSize: 18 }}>
            {active ? 'a -- b' : 'a — b'}
          </text>
          <line className="guide-caret" x1={active ? 106 : 98} y1={84} x2={active ? 106 : 98} y2={106} />
          <text className="guide-sketch-label is-accent" x={62} y={142}>
            {active ? 'Back to the literal -- you typed' : 'Auto-converted on type'}
          </text>
        </g>
      );
    }

    case 'page-image-resize': {
      const imgW = active ? 186 : 122;
      const imgH = active ? 104 : 68;
      return (
        <g>
          <PageFrame />
          <g style={{ transform: 'translate(64px, 34px)' }}>
            <rect x={0} y={0} width={imgW} height={imgH} fill={fillQuiet} opacity={0.35} />
            {penBox(0, 0, imgW, imgH, `im:${imgW}`, 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
            <circle cx={imgW} cy={imgH} r={4.5} fill="var(--accent)" />
          </g>
          <text className="guide-mono-text" x={64} y={168}>{`style="zoom:${active ? '75%' : '50%'}"`}</text>
        </g>
      );
    }

    case 'page-blank-lines': {
      return (
        <g>
          <PageFrame />
          <text className="guide-cell-text" x={60} y={48}>第一段结论。</text>
          {active && (
            <g>
              {penLine(60, 82, 290, 82, 'bl-1', 'is-accent is-dashed').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
              <text className="guide-sketch-label is-accent" x={60} y={76}>blank line kept in file</text>
            </g>
          )}
          <text className="guide-cell-text" x={60} y={active ? 124 : 84}>第二段细节。</text>
        </g>
      );
    }

    case 'page-math': {
      return (
        <g>
          <PageFrame />
          <text className="guide-cell-text" x={60} y={56}>$8,000 - $50,000</text>
          <text className="guide-sketch-label" x={200} y={56}>plain text</text>
          <text className="guide-cell-text" x={60} y={96}>M-1~M-6、D-1~D-5</text>
          <text className="guide-sketch-label" x={200} y={96}>plain range</text>
          <text className="guide-cell-text" x={60} y={138} fill={active ? 'var(--accent)' : 'var(--ink)'}>
            E = mc²   ·   H₂O
          </text>
          <text className="guide-sketch-label is-accent" x={200} y={138}>{active ? 'rendered' : 'math & sub'}</text>
        </g>
      );
    }

    default:
      return <PageFrame />;
  }
}

/* --------------------------------------------------- miniature window scenes */

function MiniWindow({ rail = true, right = false }: { rail?: boolean; right?: boolean }) {
  return (
    <g>
      <rect className="guide-row-face" x={18} y={12} width={324} height={174} rx={6} />
      {penBox(18, 12, 324, 174, 'mw', 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
      {penLine(18, 32, 342, 32, 'mw-tb', 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
      <circle cx={30} cy={22} r={2.5} fill="var(--muted)" />
      <circle cx={39} cy={22} r={2.5} fill="var(--muted)" />
      <circle cx={48} cy={22} r={2.5} fill="var(--muted)" />
      {rail && penLine(96, 32, 96, 186, 'mw-rail', 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
      {right && penLine(246, 32, 246, 186, 'mw-right', 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
    </g>
  );
}

function renderWindowScene(
  scene: SceneId,
  step: number,
  active: boolean,
  final: boolean,
  hatchId: string,
) {
  const fillHatch = `url(#${hatchId})`;
  switch (scene) {
    case 'win-quick-open':
    case 'win-quick-preview': {
      const source = scene === 'win-quick-preview' && active;
      const splitX = scene === 'win-quick-preview' && final ? 196 : 172;
      return (
        <g>
          <MiniWindow />
          <g style={{ transform: 'translate(54px, 38px)' }}>
            <rect className="guide-row-face" x={0} y={0} width={252} height={134} rx={5} />
            {penBox(0, 0, 252, 134, 'qo', 'is-head').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
            {penLine(0, 26, 252, 26, 'qo-h', 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
            <text className="guide-mono-text" x={10} y={17}>{active ? 'error review' : 'Search notes…'}</text>
            {penLine(splitX - 54, 26, splitX - 54, 134, `qo-s:${splitX}`, 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
            <rect x={4} y={32} width={splitX - 62} height={22} fill={fillHatch} opacity={0.55} />
            <text className="guide-sketch-label" x={10} y={47}>error-review.md</text>
            <text className="guide-sketch-label" x={10} y={71}>薅羊毛排查.md</text>
            <text className="guide-sketch-label" x={10} y={95}>需求归属总表.md</text>
            <text className={source ? 'guide-mono-text' : 'guide-sketch-label'} x={splitX - 46} y={48}>
              {source ? '1 # 修复计划' : '修复计划'}
            </text>
            <text className={source ? 'guide-mono-text' : 'guide-sketch-label'} x={splitX - 46} y={70}>
              {source ? '2 | M-6 | 透传 |' : '• M-6 透传 IP'}
            </text>
          </g>
        </g>
      );
    }

    case 'win-palette': {
      return (
        <g>
          <MiniWindow />
          <g style={{ transform: 'translate(76px, 42px)' }}>
            <rect className="guide-row-face" x={0} y={0} width={208} height={116} rx={5} />
            {penBox(0, 0, 208, 116, 'pal', 'is-head').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
            {penLine(0, 26, 208, 26, 'pal-h', 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
            <text className="guide-mono-text" x={10} y={17}>{active ? '> table row' : '> Command…'}</text>
            <rect x={4} y={32} width={200} height={22} fill={fillHatch} opacity={0.5} />
            <text className="guide-sketch-label" x={10} y={47}>Add Row Below</text>
            <text className="guide-mono-text" x={166} y={47}>⌘↩</text>
            <text className="guide-sketch-label" x={10} y={72}>Delete Row</text>
            <text className="guide-mono-text" x={156} y={72}>⇧⌘⌫</text>
            <text className="guide-sketch-label" x={10} y={96}>Move Row Up</text>
            <text className="guide-mono-text" x={156} y={96}>⌃⌘↑</text>
          </g>
        </g>
      );
    }

    case 'win-rail': {
      const tab = step === 1 ? 'Outline' : 'Files';
      return (
        <g>
          <MiniWindow />
          <rect x={22} y={36} width={70} height={18} fill={fillHatch} opacity={0.5} />
          <text className="guide-sketch-label is-accent" x={28} y={49}>{tab}</text>
          {step === 1 ? (
            <>
              <text className="guide-sketch-label" x={26} y={74}># 计划</text>
              <text className="guide-sketch-label" x={32} y={96}>## 注册</text>
              <text className="guide-sketch-label" x={32} y={118}>## 限流</text>
            </>
          ) : (
            <>
              <text className="guide-sketch-label" x={26} y={74}>▸ TODOs</text>
              <text className="guide-sketch-label" x={32} y={96}>plan.md</text>
              <text className="guide-sketch-label" x={32} y={118}>page.html</text>
              <circle cx={86} cy={114} r={3} fill="var(--accent)" />
            </>
          )}
          <text className="guide-cell-text" x={118} y={72}>文档正文保持原位</text>
          {penLine(118, 92, 310, 92, 'wr-1', 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
          {penLine(118, 114, 290, 114, 'wr-2', 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
        </g>
      );
    }

    case 'win-quick-outline': {
      return (
        <g>
          <MiniWindow />
          <text className="guide-sketch-label" x={28} y={54}>Files</text>
          <text className="guide-sketch-label" x={28} y={76}>plan.md</text>
          <g style={{ transform: 'translate(114px, 44px)' }}>
            <rect className="guide-row-face" x={0} y={0} width={196} height={112} rx={5} />
            {penBox(0, 0, 196, 112, 'qout', 'is-head').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
            <text className="guide-mono-text" x={10} y={18}>{active ? '# 限流' : '# Go to Heading'}</text>
            {penLine(0, 26, 196, 26, 'qout-h', 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
            <rect x={4} y={32} width={188} height={22} fill={fillHatch} opacity={0.55} />
            <text className="guide-sketch-label" x={10} y={47}>H2  注册限流与透传</text>
            <text className="guide-sketch-label" x={10} y={72}>H3  一次性邮箱拦截</text>
            <text className="guide-sketch-label" x={10} y={96}>H2  验证与回滚</text>
          </g>
        </g>
      );
    }

    case 'win-note-info':
    case 'win-history':
    case 'win-memory': {
      const tabTitle = scene === 'win-history' ? 'History' : scene === 'win-memory' ? 'Related' : 'Note Info';
      return (
        <g>
          <MiniWindow rail={false} right />
          <text className="guide-cell-text" x={38} y={66}>文档正文</text>
          {penLine(38, 86, 218, 86, 'ni-1', 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
          {penLine(38, 108, 200, 108, 'ni-2', 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
          <rect x={250} y={36} width={88} height={20} fill={fillHatch} opacity={active ? 0.55 : 0.25} />
          <text className="guide-sketch-label is-accent" x={256} y={50}>{tabTitle}</text>
          {penLine(254, 72, 334, 72, 'ni-t', 'is-accent').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
          <circle cx={268} cy={72} r={3} fill="var(--accent)" />
          <circle cx={294} cy={72} r={3} fill="var(--ink)" />
          <circle cx={322} cy={72} r={3} fill="var(--accent)" />
          <text className="guide-sketch-label" x={254} y={102}>{scene === 'win-history' ? 'a61a207  +12 -3' : scene === 'win-memory' ? 'Ask the vault…' : '12 commits'}</text>
          <text className="guide-sketch-label" x={254} y={124}>{scene === 'win-history' ? '[  ] step · Restore' : scene === 'win-memory' ? '3 related notes' : '4 links · 1,240 w'}</text>
        </g>
      );
    }

    case 'win-find': {
      return (
        <g>
          <MiniWindow rail={false} />
          <g style={{ transform: 'translate(174px, 38px)' }}>
            <rect className="guide-row-face" x={0} y={0} width={158} height={26} rx={4} />
            {penBox(0, 0, 158, 26, 'fb', 'is-accent').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
            <text className="guide-mono-text" x={8} y={17}>IP  {active ? '2/3' : '1/3'}</text>
          </g>
          <rect x={92} y={84} width={22} height={18} fill={fillHatch} opacity={active ? 0.25 : 0.7} />
          <text className="guide-cell-text" x={44} y={98}>透传真实 IP 到下游</text>
          <rect x={92} y={120} width={22} height={18} fill={fillHatch} opacity={active ? 0.7 : 0.25} />
          <text className="guide-cell-text" x={44} y={134}>校验来源 IP 限流</text>
        </g>
      );
    }

    case 'win-search': {
      return (
        <g>
          <MiniWindow />
          <text className="guide-mono-text" x={24} y={50}>rate_limit</text>
          {penLine(22, 56, 90, 56, 'ws-i', 'is-accent').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
          <rect x={22} y={64} width={70} height={22} fill={fillHatch} opacity={active ? 0.55 : 0.3} />
          <text className="guide-sketch-label" x={26} y={79}>plan.md</text>
          <text className="guide-sketch-label" x={26} y={103}>api.md</text>
          <text className="guide-sketch-label" x={26} y={127}>audit.md</text>
          <text className="guide-cell-text" x={116} y={78}>匹配的笔记保持同步展开</text>
        </g>
      );
    }

    case 'win-trail': {
      const idx = active ? 1 : 2;
      return (
        <g>
          <MiniWindow rail={false} />
          <text className="guide-cell-text" x={46} y={88}>{active ? '← 12-07 薅羊毛排查.md' : 'error-review与修复计划.md'}</text>
          {penLine(18, 162, 342, 162, 'wt-sb', 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
          {[0, 1, 2, 3].map((dot) => (
            <circle key={dot} cx={154 + dot * 16} cy={174} r={dot === idx ? 4 : 2.5}
              fill={dot === idx ? 'var(--accent)' : 'var(--muted)'} />
          ))}
        </g>
      );
    }

    case 'win-tags': {
      return (
        <g>
          <MiniWindow rail={false} />
          <g style={{ transform: 'translate(54px, 42px)' }}>
            <rect className="guide-row-face" x={0} y={0} width={252} height={120} rx={5} />
            {penBox(0, 0, 252, 120, 'tg', 'is-head').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
            {penLine(108, 0, 108, 120, 'tg-m', 'is-quiet').map((p, i) => <path key={i} d={p.d} className={p.cls} />)}
            <rect x={active ? 112 : 4} y={12} width={active ? 136 : 100} height={22} fill={fillHatch} opacity={0.55} />
            <text className="guide-sketch-label" x={12} y={27}>#security  14</text>
            <text className="guide-sketch-label" x={12} y={53}>#noto       9</text>
            <text className="guide-sketch-label" x={12} y={79}>#todo       6</text>
            <text className="guide-sketch-label" x={118} y={27}>error-review.md</text>
            <text className="guide-sketch-label" x={118} y={53}>薅羊毛排查.md</text>
          </g>
        </g>
      );
    }

    case 'win-tree-focus':
    case 'win-tree-collapse': {
      const focused = scene === 'win-tree-focus' && active;
      const collapsed = scene === 'win-tree-collapse' && active;
      return (
        <g>
          <MiniWindow />
          {focused ? (
            <>
              <rect x={20} y={34} width={74} height={18} fill={fillHatch} opacity={0.5} />
              <text className="guide-sketch-label is-accent" x={24} y={47}>← TODOs</text>
              <text className="guide-sketch-label" x={26} y={74}>plan.md</text>
              <text className="guide-sketch-label" x={26} y={96}>notes.md</text>
            </>
          ) : collapsed ? (
            <>
              <text className="guide-sketch-label" x={24} y={54}>▸ A000</text>
              <text className="guide-sketch-label" x={24} y={76}>▸ B000</text>
              <text className="guide-sketch-label is-accent" x={24} y={98}>▾ TODOs</text>
              <text className="guide-sketch-label" x={34} y={118}>plan.md</text>
            </>
          ) : (
            <>
              <text className="guide-sketch-label" x={24} y={52}>▾ A000</text>
              <text className="guide-sketch-label" x={34} y={70}>md.md</text>
              <text className="guide-sketch-label" x={24} y={90}>▾ B000</text>
              <text className="guide-sketch-label" x={34} y={108}>net.md</text>
              <text className="guide-sketch-label" x={24} y={128}>▾ TODOs</text>
              <text className="guide-sketch-label" x={34} y={146}>plan.md</text>
            </>
          )}
          <text className="guide-cell-text" x={118} y={84}>当前文档保持展开</text>
        </g>
      );
    }

    case 'win-tree-drag': {
      const arr = penArrowPaths(82, 68, 108, 92, 82, 114);
      return (
        <g>
          <MiniWindow />
          <text className="guide-sketch-label" x={26} y={52}>▸ 归档</text>
          <rect x={22} y={58} width={68} height={20} fill={fillHatch} opacity={active ? 0.6 : 0.3} />
          <text className="guide-sketch-label" x={26} y={72}>plan.md</text>
          <text className="guide-sketch-label" x={26} y={116}>▸ 目标目录</text>
          {active && (
            <g>
              <path className="guide-pen is-accent guide-arrow" d={arr.shaft} />
              <path className="guide-pen is-accent guide-arrow" d={arr.head} />
              <text className="guide-sketch-label is-accent" x={118} y={104}>4 links rewritten · Undo</text>
            </g>
          )}
        </g>
      );
    }

    case 'win-files':
    default: {
      return (
        <g>
          <MiniWindow />
          <text className="guide-sketch-label" x={26} y={54}>plan.md</text>
          {active && (
            <>
              <rect x={22} y={62} width={70} height={20} fill={fillHatch} opacity={0.55} />
              <text className="guide-sketch-label is-accent" x={26} y={76}>Untitled.md</text>
            </>
          )}
          <text className="guide-cell-text" x={118} y={86}>{active ? '新笔记就绪，直接输入' : '随时新建、保存与恢复'}</text>
        </g>
      );
    }
  }
}
