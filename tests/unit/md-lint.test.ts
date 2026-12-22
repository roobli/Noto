/**
 * @vitest-environment happy-dom
 */
import { describe, expect, it } from 'vitest';
import { lintMarkdown } from '../../scripts/md-lint.mjs';

describe('md-lint Mermaid & inline SVG checker + auto-fixer', () => {
  it('detects and fixes bare CJK/punctuation labels in Mermaid xychart-beta', async () => {
    const md = [
      '# Bench',
      '',
      '```mermaid',
      'xychart-beta',
      '    title "吞吐对比"',
      '    x-axis [H200默认, delta-io/delta, apache/polaris(最大单厂)]',
      '    y-axis "TPS" 0 --> 100',
      '    bar [80, 60, 40]',
      '```',
      '',
    ].join('\n');

    const res = await lintMarkdown(md);
    expect(res.issues).toHaveLength(1);
    expect(res.issues[0]).toMatchObject({ rule: 'mermaid/xychart-quotes', fixable: true });
    expect(res.changed).toBe(true);
    expect(res.fixedText).toContain('x-axis ["H200默认", "delta-io/delta", "apache/polaris(最大单厂)"]');

    // Re-linting the fixed output must report zero issues.
    const second = await lintMarkdown(res.fixedText);
    expect(second.issues).toEqual([]);
  });

  it('detects and fixes HH:MM colons in Mermaid timeline period labels', async () => {
    const md = [
      '```mermaid',
      'timeline',
      '    title 日程',
      '    21:30 : 美国初请失业金人数',
      '    12-10 00:13 : 发现未授权访问',
      '```',
      '',
    ].join('\n');

    const res = await lintMarkdown(md);
    expect(res.issues).toHaveLength(1);
    expect(res.issues[0]).toMatchObject({ rule: 'mermaid/timeline-colon', fixable: true });
    expect(res.fixedText).toContain('21\u223630 : 美国初请失业金人数');
    expect(res.fixedText).toContain('12-10 00\u223613 : 发现未授权访问');
    expect((await lintMarkdown(res.fixedText)).issues).toEqual([]);
  });

  it('detects and fixes bare semicolons in Mermaid sequenceDiagram messages', async () => {
    const md = [
      '```mermaid',
      'sequenceDiagram',
      '    participant S',
      '    participant B',
      '    S-->>B: 204 Set-Cookie<br/>HttpOnly; Secure; SameSite=Strict',
      '```',
      '',
    ].join('\n');

    const res = await lintMarkdown(md);
    expect(res.issues).toHaveLength(1);
    expect(res.issues[0]).toMatchObject({ rule: 'mermaid/sequence-semicolon', fixable: true });
    expect(res.fixedText).toContain('HttpOnly#59; Secure#59; SameSite=Strict');
    expect((await lintMarkdown(res.fixedText)).issues).toEqual([]);
  });

  it('reports non-trivial Mermaid syntax errors as manual without mutating them', async () => {
    const md = [
      '```mermaid',
      'sequenceDiagram',
      '    participant Loop as agentLoop',
      '    Agent->>Loop: run()',
      '```',
      '',
    ].join('\n');

    const res = await lintMarkdown(md);
    expect(res.issues).toHaveLength(1);
    expect(res.issues[0]).toMatchObject({ rule: 'mermaid/parse', fixable: false });
    expect(res.changed).toBe(false);
    expect(res.fixedText).toBe(md);
  });

  it('fixes blank lines inside <svg>, single-line <svg>, and adjacent captions while ignoring fenced code', async () => {
    const md = [
      '```html',
      '<svg viewBox="0 0 10 10">',
      '',
      '  <rect width="10" height="10" />',
      '</svg>',
      '```',
      '',
      '<svg viewBox="0 0 100 50">',
      '  <rect width="100" height="50" />',
      '',
      '  <!-- label -->',
      '  <text x="10" y="20">Hi</text>',
      '</svg>',
      '*数据：示例。*',
      '',
      '<svg viewBox="0 0 80 40"><rect width="80" height="40" /></svg>',
      '*数据：单行。*',
      '',
    ].join('\n');

    const res = await lintMarkdown(md);
    expect(res.issues.map((i) => i.rule)).toEqual([
      'svg/blank-lines',
      'svg/adjacent-caption',
      'svg/single-line',
      'svg/adjacent-caption',
    ]);
    // Code fence example is untouched.
    expect(res.fixedText).toContain('```html\n<svg viewBox="0 0 10 10">\n\n  <rect width="10" height="10" />\n</svg>\n```');
    // Re-linting the fixed output is completely clean.
    expect((await lintMarkdown(res.fixedText)).issues).toEqual([]);
  });

  it('does not flag single-line <svg> already wrapped inside a valid <div> HTML block', async () => {
    const md = [
      '<div>',
      '<svg viewBox="0 0 100 50"><rect width="100" height="50" /></svg>',
      '</div>',
      '',
      '*Caption.*',
      '',
    ].join('\n');

    const res = await lintMarkdown(md);
    expect(res.issues).toEqual([]);
    expect(res.changed).toBe(false);
  });
});
