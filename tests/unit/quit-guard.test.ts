import { describe, expect, it } from 'vitest';
import { QuitGuard } from '../../src/main/quit-guard';

function guard() {
  const logged: [string, Record<string, unknown> | undefined][] = [];
  const exits: number[] = [];
  let timer: { run: () => void; ms: number } | null = null;
  let uncaught: ((error: unknown) => void) | null = null;
  let clock = 1000;
  const subject = new QuitGuard({
    deadlineMs: 20_000,
    log: (event, details) => logged.push([event, details]),
    exit: (code) => exits.push(code),
    openWindows: () => [{ visible: true, page: 'noto' }],
    onUncaught: (listener) => { uncaught = listener; },
    now: () => clock,
    setTimer: (run, ms) => { timer = { run, ms }; },
  });
  return {
    subject, logged, exits,
    timer: () => timer,
    throwUncaught: (error: unknown) => uncaught?.(error),
    tick: (ms: number) => { clock += ms; },
  };
}

describe('the quit guard', () => {
  it('does nothing before a quit begins', () => {
    const { subject, logged, timer } = guard();
    subject.reached('will-quit');
    expect(logged).toEqual([]);
    expect(timer()).toBeNull();
  });

  it('logs each stage with the time since the quit began, and arms one deadline', () => {
    const { subject, logged, timer, tick } = guard();
    subject.begin();
    subject.begin();
    tick(120);
    subject.reached('steps-done');
    tick(30);
    subject.reached('will-quit');
    expect(logged.map(([event]) => event)).toEqual(['quit_started', 'quit_steps_done', 'quit_will_quit']);
    expect(logged[2]![1]).toEqual({ ms: 150 });
    expect(timer()!.ms).toBe(20_000);
  });

  it('past the deadline, logs the stage and what is open, then exits', () => {
    const { subject, logged, exits, timer, tick } = guard();
    subject.begin();
    subject.reached('steps-done');
    tick(20_000);
    timer()!.run();
    expect(logged.at(-1)).toEqual(['quit_stalled', { stage: 'steps-done', ms: 20_000, windows: [{ visible: true, page: 'noto' }] }]);
    expect(exits).toEqual([0]);
  });

  it('logs an exception on the way out by its code, not its message', () => {
    const { subject, logged, exits, throwUncaught } = guard();
    subject.begin();
    throwUncaught(new Error('EPERM: operation not permitted, unlink /Users/someone/notes/secret.md'));
    throwUncaught('not an error');
    expect(logged.slice(1)).toEqual([
      ['quit_error', { stage: 'started', name: 'Error', code: 'EPERM' }],
      ['quit_error', { stage: 'started', name: 'string', code: 'THROWN' }],
    ]);
    expect(exits).toEqual([]);
  });
});
