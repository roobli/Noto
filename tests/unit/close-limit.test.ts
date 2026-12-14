import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeWithin, eventsSince, evidenceFile } from '../e2e/close-limit';

/** An app whose close comes back only when its process is ended, or after `ends` ms. */
function app(ends: number | null = null) {
  let gone: () => void = () => {};
  const closed = new Promise<void>((resolve) => { gone = resolve; });
  let killed = 0;
  return {
    app: { close: () => closed, process: () => ({ kill: () => { killed += 1; gone(); return true; } }) },
    close: () => { if (ends !== null) setTimeout(gone, ends); return closed; },
    killed: () => killed,
  };
}

describe('the limit on closing a test build', () => {
  const said: string[] = [];
  const options = { limitMs: 30, endedMs: 30, checkMs: 10, say: (line: string) => { said.push(line); } };
  afterEach(() => { said.length = 0; });

  it('leaves a close that comes back alone', async () => {
    const quick = app(1);
    await closeWithin(quick.app, quick.close, () => ['quit_started', 'quit_will_quit'], options);
    await new Promise((resolve) => { setTimeout(resolve, 60); });
    expect(quick.killed()).toBe(0);
    expect(said).toEqual([]);
  });

  it('ends a process that is still there after Noto has quit, and says so', async () => {
    const flushing = app();
    await closeWithin(flushing.app, flushing.close, () => ['quit_started', 'quit_steps_done', 'quit_will_quit'], options);
    expect(flushing.killed()).toBe(1);
    expect(said).toHaveLength(1);
    expect(said[0]).toContain('had quit');
  });

  it('goes on when even the ended process does not go', async () => {
    const held = app();
    let killed = 0;
    const target = { ...held.app, process: () => ({ kill: () => { killed += 1; return true; } }) };
    await closeWithin(target, held.close, () => ['quit_will_quit'], options);
    expect(killed).toBe(1);
    expect(said).toHaveLength(2);
    expect(said[1]).toContain('going on without it');
  });

  it('does not end a Noto that is stuck itself, and shows how far it got, once', async () => {
    const stuck = app();
    const outcome = await Promise.race([
      closeWithin(stuck.app, stuck.close, () => ['workspace_folder_opened', 'quit_started'], options).then(() => 'closed'),
      new Promise((resolve) => { setTimeout(() => resolve('waiting'), 120); }),
    ]);
    expect(outcome).toBe('waiting');
    expect(stuck.killed()).toBe(0);
    expect(said).toEqual(['Noto has not finished quitting after 0.03 s. Its last events: workspace_folder_opened, quit_started']);
    stuck.app.process().kill();
  });

  it('reads only this launch, not an earlier one in the same folder', () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'noto-close-'));
    try {
      const file = evidenceFile({ args: [`--user-data-dir=${folder}`, 'vault'], env: {} })!;
      expect(file).toBe(path.join(folder, 'evidence', 'main.ndjson'));
      expect(eventsSince(file, 0)).toEqual([]);
      mkdirSync(path.dirname(file));
      const line = (event: string, at: number) => `${JSON.stringify({ timestamp: new Date(at).toISOString(), event })}\n`;
      writeFileSync(file, `${line('quit_will_quit', 1000)}${line('workspace_folder_opened', 5000)}{"timest`);
      expect(eventsSince(file, 4000)).toEqual(['workspace_folder_opened']);
      expect(evidenceFile({ args: ['vault'], env: {} })).toBeNull();
    } finally { rmSync(folder, { recursive: true, force: true }); }
  });
});
