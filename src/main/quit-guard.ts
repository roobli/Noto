/**
 * A quit that always ends.
 *
 * Once a quit is under way (not held for unsaved notes), nothing may keep
 * the process alive for good. Two things could, and either looks the same
 * from outside, a window gone and a process left:
 *
 * - An exception on the way out. With no listener, Electron answers an
 *   uncaught exception in the main process with a modal error box, which
 *   blocks the main thread until someone clicks it. On a test machine nobody
 *   does; for a reader it is a box about a program they already closed.
 * - Something that keeps holding the quit: a step that never settles, a
 *   window whose close never completes.
 *
 * So the guard, from the first quit on: logs each stage it reaches, logs an
 * exception instead of raising the box, and past a deadline logs what was
 * still open and exits. The deadline is well past the shutdown steps' own
 * deadlines (fifteen seconds together), so it only ever ends a quit that
 * was not going to end.
 *
 * It covers the quit up to `will-quit`. After that the main process runs no
 * more JavaScript and Chromium flushes its profile to disk, which on a busy
 * disk can keep the process, its window long gone, for half a minute.
 */

export const QUIT_DEADLINE_MS = 20_000;

export interface QuitGuardOptions {
  readonly deadlineMs?: number;
  readonly log: (event: string, details?: Record<string, unknown>) => void;
  /** Ends the process at once, skipping anything left (`app.exit`). */
  readonly exit: (code: number) => void;
  /** What is still open, for the log when the deadline passes. */
  readonly openWindows: () => readonly Record<string, unknown>[];
  /** Listen for uncaught exceptions (`process.on('uncaughtException', …)`). */
  readonly onUncaught: (listener: (error: unknown) => void) => void;
  readonly now?: () => number;
  readonly setTimer?: (run: () => void, ms: number) => unknown;
}

export class QuitGuard {
  private started: number | null = null;
  private stage = 'running';

  constructor(private readonly options: QuitGuardOptions) {}

  /** A quit has begun that nothing is holding for the reader. Only the first call counts. */
  begin(): void {
    if (this.started !== null) return;
    const now = this.options.now ?? Date.now;
    this.started = now();
    this.stage = 'started';
    this.options.log('quit_started', {});
    this.options.onUncaught((error) => {
      this.options.log('quit_error', {
        stage: this.stage,
        name: error instanceof Error ? error.name : typeof error,
        // The code before the first colon only, as elsewhere in the evidence: a message can carry a path.
        code: error instanceof Error ? error.message.split(':', 1)[0] : 'THROWN',
      });
    });
    const deadline = this.options.deadlineMs ?? QUIT_DEADLINE_MS;
    const setTimer = this.options.setTimer ?? ((run: () => void, ms: number) => setTimeout(run, ms));
    setTimer(() => {
      this.options.log('quit_stalled', { stage: this.stage, ms: now() - (this.started ?? now()), windows: this.options.openWindows() });
      this.options.exit(0);
    }, deadline);
  }

  /** The quit reached `stage`; logged with the time since it began. */
  reached(stage: string): void {
    if (this.started === null) return;
    this.stage = stage;
    this.options.log(`quit_${stage.replace(/-/g, '_')}`, { ms: (this.options.now ?? Date.now)() - this.started });
  }
}
