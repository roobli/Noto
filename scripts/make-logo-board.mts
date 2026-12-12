/**
 * Noto's logo board: one HTML file with nothing beside it, and the SVG files
 * a note can show as plain images. Drawn from `src/shared/brand/mark.ts`, so
 * the board, the app icon and the window never disagree.
 *
 * Self-contained on purpose: no script and no file next to it. Each shape is
 * a `<symbol>` written once; every tile is a `<use>` coloured by CSS custom
 * properties, which pass into the use's copy. The ribbon breathes by SVG's
 * own animation, which runs wherever SVG does: a browser, Noto's page view,
 * an `<img>` in a note.
 *
 * Usage: node scripts/make-logo-board.mts <board.html> [<folder for the svg files>]
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  appIconSvg,
  LAYERS_PATHS,
  LAYERS_STROKE,
  MARK_COLOURS,
  MARK_WAYS,
  RIBBON,
  RIBBON_SWAY,
  ribbonBreath,
  ribbonPaths,
  seeds,
  STEP_PATH,
  STEP_STROKE,
  type MarkWay,
} from '../src/shared/brand/mark.ts';

/** Poses of one breath, as many as the window tweens between. */
const BREATH_FRAMES = 9;

const board = path.resolve(process.argv[2] ?? 'previews/2026-12-11-about-help/logo.html');
const assets = process.argv[3] ? path.resolve(process.argv[3]) : null;


/** The two faces, still or breathing, filled by `--front` and `--back`. */
function ribbon(live: boolean): string {
  const rest = ribbonPaths(RIBBON, 1);
  if (!live) return `<path d="${rest.front}" fill="var(--front)"/><path d="${rest.back}" fill="var(--back)"/>`;
  // The window's own breath (`ribbonBreath`), so the board moves as the app does.
  const poses = ribbonBreath(BREATH_FRAMES);
  const times = poses.map((_, index) => (index / (poses.length - 1)).toFixed(3)).join(';');
  const splines = Array.from({ length: poses.length - 1 }, () => '.4 0 .2 1').join(';');
  const animate = (face: 'front' | 'back') =>
    `<animate attributeName="d" dur="6.5s" repeatCount="indefinite" calcMode="spline" keyTimes="${times}" keySplines="${splines}" values="${poses.map((pose) => pose[face]).join(';')}"/>`;
  return `<path d="${rest.front}" fill="var(--front)">${animate('front')}</path><path d="${rest.back}" fill="var(--back)">${animate('back')}</path>`;
}

const seedField = seeds(34).map((seed) => `<circle cx="${seed.x.toFixed(1)}" cy="${seed.y.toFixed(1)}" r="${seed.r.toFixed(1)}"/>`).join('');

/** Colours for a tile in one way: the custom properties the symbols read. */
function vars(way: MarkWay, night: boolean): string {
  const colours = MARK_COLOURS[way];
  const gradient = colours.frontStops !== undefined;
  const front = gradient ? 'url(#g-front)' : night ? colours.frontNight : colours.front;
  const back = gradient ? 'url(#g-back)' : colours.back;
  return `--front:${front};--back:${back};--tile:${night ? colours.tileNight : colours.tile}`;
}

const tile = (way: MarkWay, night: boolean, size: number) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 256 256" style="${vars(way, night)}"><use href="#tile"/></svg>`;

/** The colourways' names in the notes' language, beside the names the app's Settings uses. */
const NAMES: Readonly<Record<MarkWay, string>> = {
  'ink-ember': '墨与余烬', 'indigo-coral': '靛蓝与珊瑚', 'teal-sun': '深青与暖阳', gradient: '流光渐变',
};

const ways = MARK_WAYS.map((way) => {
  const colours = MARK_COLOURS[way];
  const swatch = colours.frontStops ? `${colours.frontStops.join(' → ')} / ${colours.backStops!.join(' → ')}` : `${colours.front} / ${colours.back}`;
  return `<figure class="way"><figcaption><span><b>${NAMES[way]}</b> <code>${colours.name}${way === 'ink-ember' ? '，默认' : ''}</code></span><code>${swatch}</code></figcaption>
<div class="row">${[128, 64, 32, 16].map((size) => tile(way, false, size)).join('')}</div>
<div class="row night">${[64, 32, 16].map((size) => tile(way, true, size)).join('')}</div></figure>`;
}).join('\n');

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Noto 标志：翻转的丝带</title>
<!-- 由 Noto 仓库的 scripts/make-logo-board.mts 从 src/shared/brand/mark.ts 生成。单文件，无脚本，无外部依赖。 -->
<style>
:root { --paper:#FAFAF8; --ink:#17171A; --muted:#6B6B70; --line:#E6E4DF; color-scheme: light; }
* { box-sizing: border-box; }
body { margin:0; background:var(--paper); color:var(--ink); font:15px/1.65 -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", "Microsoft YaHei", sans-serif; }
main { max-width:1080px; margin:0 auto; padding:40px 28px 72px; }
h1 { margin:0 0 6px; font-size:24px; letter-spacing:-.01em; }
h2 { margin:44px 0 14px; color:var(--muted); font-size:13px; letter-spacing:.06em; }
p { max-width:46em; margin:0 0 10px; }
code { font:12px ui-monospace, "SF Mono", Menlo, monospace; color:var(--muted); }
svg { display:block; flex:none; }
.hero { display:grid; grid-template-columns:repeat(auto-fit, minmax(260px, 1fr)); gap:18px; margin-top:24px; }
.stage { display:grid; place-items:center; aspect-ratio:5/4; border-radius:22px; background:#F1EFEA; }
.stage.night { background:#141416; }
.ways { display:grid; grid-template-columns:repeat(auto-fill, minmax(290px, 1fr)); gap:16px; }
.way, .card { margin:0; padding:16px; border:1px solid var(--line); border-radius:16px; background:#fff; }
.way figcaption { display:grid; gap:2px; margin-bottom:10px; }
.row { display:flex; align-items:flex-end; gap:12px; flex-wrap:wrap; }
.row.night { margin-top:10px; padding:10px; border-radius:12px; background:#1E1E21; }
.cards { display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:16px; }
.card b { display:block; margin-top:10px; }
.card span { color:var(--muted); font-size:13px; }
.lockup { display:flex; align-items:center; gap:14px; font:600 44px/1 -apple-system, BlinkMacSystemFont, sans-serif; letter-spacing:-.025em; }
table { border-collapse:collapse; font-size:13px; }
td, th { padding:6px 14px 6px 0; border-bottom:1px solid var(--line); text-align:left; vertical-align:top; }
</style>
</head>
<body>
<svg width="0" height="0" style="position:absolute" aria-hidden="true">
  <defs>
    <linearGradient id="g-front" x1="0" y1="0" x2=".35" y2="1"><stop offset="0" stop-color="${MARK_COLOURS.gradient.frontStops![0]}"/><stop offset="1" stop-color="${MARK_COLOURS.gradient.frontStops![1]}"/></linearGradient>
    <linearGradient id="g-back" x1="0" y1="0" x2=".35" y2="1"><stop offset="0" stop-color="${MARK_COLOURS.gradient.backStops![0]}"/><stop offset="1" stop-color="${MARK_COLOURS.gradient.backStops![1]}"/></linearGradient>
    <symbol id="ribbon" viewBox="0 0 256 256">${ribbon(false)}</symbol>
    <symbol id="ribbon-live" viewBox="0 0 256 256">${ribbon(true)}</symbol>
    <symbol id="tile" viewBox="0 0 256 256"><rect width="256" height="256" rx="57" fill="var(--tile)"/><use href="#ribbon" transform="translate(128 130) scale(.76) translate(-128 -130)"/></symbol>
    <symbol id="step" viewBox="0 0 256 256"><path d="${STEP_PATH}" fill="none" stroke="currentColor" stroke-width="${STEP_STROKE}" stroke-linecap="round" stroke-linejoin="round"/></symbol>
    <symbol id="layers" viewBox="0 0 256 256"><g fill="none" stroke="currentColor" stroke-width="${LAYERS_STROKE}" stroke-linecap="round">${LAYERS_PATHS.map((d) => `<path d="${d}"/>`).join('')}</g></symbol>
    <symbol id="seeds" viewBox="0 0 256 256"><g fill="currentColor">${seedField}</g></symbol>
  </defs>
</svg>
<main>
  <h1>Noto 标志：翻转的丝带</h1>
  <p>Noto 的 n 画成一条在顶部翻过身的丝带：一条腿是它的正面，另一条是背面。同一件东西的两面，你写下的和 Noto 替你留住的。它只是一条丝带和一个字母，不属于任何地方、任何文字。</p>
  <p>在 256 网格上由一条中心线（两条腿和一个半圆）和一个随翻转变化的宽度构成，所以在任何尺寸都精确；翻转的位置沿丝带移动，标志就会呼吸。</p>

  <div class="hero">
    <div class="stage"><svg width="280" height="280" viewBox="0 0 256 256" style="${vars('ink-ember', false)}"><use href="#ribbon-live"/></svg></div>
    <div class="stage night"><svg width="280" height="280" viewBox="0 0 256 256" style="${vars('ink-ember', true)}"><use href="#ribbon-live"/></svg></div>
  </div>

  <h2>配色，作为应用图标，128 / 64 / 32 / 16</h2>
  <div class="ways">
${ways}
  </div>

  <h2>单色与反白</h2>
  <div class="row">
    <svg width="112" height="112" viewBox="0 0 256 256" style="--front:#17171A;--back:#17171A;--tile:#fff"><use href="#tile"/></svg>
    <svg width="112" height="112" viewBox="0 0 256 256" style="--front:#17171A;--back:#17171A73;--tile:#fff"><use href="#tile"/></svg>
    <svg width="112" height="112" viewBox="0 0 256 256" style="--front:#fff;--back:#ffffff80;--tile:#17171A"><use href="#tile"/></svg>
    <svg width="112" height="112" viewBox="0 0 256 256" style="--front:#fff;--back:#fff;--tile:#FF6B3D"><use href="#tile"/></svg>
  </div>

  <h2>与名字并排</h2>
  <div class="row" style="gap:36px">${(['ink-ember', 'indigo-coral', 'teal-sun'] as const).map((way) => `<span class="lockup"><svg width="56" height="56" viewBox="0 0 256 256" style="${vars(way, false)}"><use href="#ribbon"/></svg>Noto</span>`).join('')}</div>

  <h2>三个同伴，各有一份工作</h2>
  <div class="cards">
    <div class="card"><svg width="88" height="88" style="color:var(--ink)"><use href="#step"/></svg><b>迈步</b><span>n 正在迈出一步，右腿向前。表示向前：有新版本时标题栏的版本签、更新卡片、“新内容”的标题。</span></div>
    <div class="card"><svg width="88" height="88" style="color:var(--ink)"><use href="#seeds"/></svg><b>种子</b><span>按黄金角排布的种子，越往外越饱满。表示生长：文件夹空白页上一粒种子一篇笔记，启动和检查更新时向外生长。</span></div>
    <div class="card"><svg width="88" height="88" style="color:var(--ink)"><use href="#layers"/></svg><b>层</b><span>两道拱围着一个光标，每一道是留下的一个版本。表示保留：Changes 的图标。</span></div>
  </div>

  <h2>规格</h2>
  <table>
    <tr><th>网格</th><td>256；应用图标在 1024 画布上取 824 的圆角方块（macOS 网格），标志占方块的 76%</td></tr>
    <tr><th>丝带</th><td>中心线：半径 ${RIBBON.r}，顶 ${RIBBON.top}，脚 ${RIBBON.foot}；面宽 ${RIBBON.W}；翻转点在笔画的 ${RIBBON.at}；呼吸时左右移动 ${RIBBON_SWAY}，一次 6.5 秒</td></tr>
    <tr><th>默认配色</th><td>墨 ${MARK_COLOURS['ink-ember'].front}（夜间 ${MARK_COLOURS['ink-ember'].frontNight}）、余烬 ${MARK_COLOURS['ink-ember'].back}；方块 ${MARK_COLOURS['ink-ember'].tile} / ${MARK_COLOURS['ink-ember'].tileNight}</td></tr>
    <tr><th>线条图标</th><td>16 方格，描边 1.5，圆头圆角；迈步与层是这一语言的大号版本</td></tr>
    <tr><th>来源</th><td><code>src/shared/brand/mark.ts</code>；图标文件 <code>node scripts/make-mark.mts &amp;&amp; pnpm icons</code>；本页 <code>node scripts/make-logo-board.mts</code></td></tr>
  </table>
</main>
</body>
</html>
`;

mkdirSync(path.dirname(board), { recursive: true });
writeFileSync(board, html);

if (assets) {
  // Plain SVG files a Markdown note shows with an image link: Noto, Typora, GitHub and Obsidian all draw them.
  mkdirSync(assets, { recursive: true });
  const colours = MARK_COLOURS['ink-ember'];
  const mark = (live: boolean, night: boolean) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">${ribbon(live).replace(/var\(--front\)/g, night ? colours.frontNight : colours.front).replace(/var\(--back\)/g, colours.back)}</svg>\n`;
  // Sized for a note: an image link shows a file at its own size, and a note should not need HTML to shrink it.
  const sized = (svg: string, width: number, height: number) => svg.replace(/ width="\d+" height="\d+"/, ` width="${width}" height="${height}"`);
  writeFileSync(path.join(assets, 'noto-icon.svg'), sized(appIconSvg('ink-ember', false), 200, 200));
  writeFileSync(path.join(assets, 'noto-icon-dark.svg'), sized(appIconSvg('ink-ember', true), 200, 200));
  writeFileSync(path.join(assets, 'noto-mark.svg'), sized(mark(true, false), 120, 120));
  const companion = (inner: string, x: number) => `<g transform="translate(${x} 0)" color="${colours.front}">${inner}</g>`;
  writeFileSync(path.join(assets, 'noto-family.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1088 256" width="544" height="128">
<g>${ribbon(false).replace(/var\(--front\)/g, colours.front).replace(/var\(--back\)/g, colours.back)}</g>
${companion(`<path d="${STEP_PATH}" fill="none" stroke="currentColor" stroke-width="${STEP_STROKE}" stroke-linecap="round" stroke-linejoin="round"/>`, 288)}
${companion(`<g fill="currentColor">${seedField}</g>`, 560)}
${companion(`<g fill="none" stroke="currentColor" stroke-width="${LAYERS_STROKE}" stroke-linecap="round">${LAYERS_PATHS.map((d) => `<path d="${d}"/>`).join('')}</g>`, 832)}
</svg>
`);
}
console.log(`logo board written to ${board}${assets ? `, svg files to ${assets}` : ''}`);
