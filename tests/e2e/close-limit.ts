/**
 * A limit on waiting for a Noto that has already quit.
 *
 * Playwright's `close` asks the app to quit and waits, with no limit, for the
 * process to end. After `will-quit`, Noto's own work is done (about a tenth of
 * a second), but Chromium still flushes its profile to disk before it lets the
 * process go, and on a busy disk the main thread waited up to half a minute
 * for a background thread's `fsync` (sampled on a Mac under load). On hosted
 * runners a close went past the test's 90 seconds twice, 2026-12-07 on Windows
 * and 2026-12-14 on macOS, each after a test that had passed. That it was this
 * there too is likely, not known: the retry had emptied the evidence.
 *
 * So past a limit the evidence decides. When it says this launch reached
 * `will-quit`, what is left is the profile of a throwaway folder, and the
 * process is ended; one held inside an `fsync` goes only when that returns, so
 * the wait after that has a limit too. When the evidence does not say so, Noto itself is stuck: the close goes on
 * waiting and the test fails as it should, with the last events in the output,
 * since a retry empties the folder they are in.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';

export const CLOSE_LIMIT_MS = 30_000;
/** How long an ended process is given to go before the test goes on without it. */
export const ENDED_LIMIT_MS = 15_000;

/** The part of Playwright's Electron application this needs. */
export interface Closable {
  close(): Promise<void>;
  process(): { kill(signal: 'SIGKILL'): boolean };
}

interface LaunchOptions {
  readonly args?: readonly string[];
  readonly env?: Readonly<Record<string, string | undefined>>;
}

/** Where a launch writes its evidence, or null when its arguments do not say. */
export function evidenceFile(options: LaunchOptions | undefined): string | null {
  const directory = (options?.env ?? process.env).NTO_EVIDENCE_DIR;
  if (directory) return path.join(directory, 'main.ndjson');
  const userData = options?.args?.find((argument) => argument.startsWith('--user-data-dir='));
  return userData ? path.join(userData.slice('--user-data-dir='.length), 'evidence', 'main.ndjson') : null;
}

/** The names of the events logged since `since`; a folder launched twice holds the earlier quit too. */
export function eventsSince(file: string | null, since: number): string[] {
  if (file === null) return [];
  let text: string;
  try { text = readFileSync(file, 'utf8'); } catch { return []; }
  return text.split('\n').flatMap((line) => {
    try {
      const entry = JSON.parse(line) as { event: string; timestamp: string };
      return Date.parse(entry.timestamp) >= since ? [entry.event] : [];
    } catch { return []; }
  });
}

/** Close `app`, ending its process once it is past `limitMs` and its evidence says Noto had quit. */
export async function closeWithin(
  app: Closable,
  close: () => Promise<void>,
  events: () => readonly string[],
  { limitMs = CLOSE_LIMIT_MS, endedMs = ENDED_LIMIT_MS, checkMs = 1000, say = (line: string) => console.log(line) } = {},
): Promise<void> {
  let said = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let goOn: () => void = () => {};
  const givenUp = new Promise<void>((resolve) => { goOn = resolve; });
  const check = () => {
    const seen = events();
    if (seen.includes('quit_will_quit')) {
      say(`Noto had quit and its process was still there after ${limitMs / 1000} s, flushing its profile; ended it.`);
      app.process().kill('SIGKILL');
      timer = setTimeout(() => {
        say(`The ended process is still held by the disk after ${endedMs / 1000} s; going on without it.`);
        goOn();
      }, endedMs);
      return;
    }
    if (!said) say(`Noto has not finished quitting after ${limitMs / 1000} s. Its last events: ${seen.slice(-12).join(', ') || 'none'}`);
    said = true;
    timer = setTimeout(check, checkMs);
  };
  timer = setTimeout(check, limitMs);
  try { await Promise.race([close(), givenUp]); } finally { clearTimeout(timer); }
}

/** Give every application `electron` launches from here on that limit on its `close`. */
export function limitClose<Options extends LaunchOptions, App extends Closable>(
  electron: { launch(options?: Options): Promise<App> },
): void {
  const launch = electron.launch.bind(electron);
  electron.launch = async (options?: Options) => {
    const since = Date.now();
    const app = await launch(options);
    const close = app.close.bind(app);
    app.close = () => closeWithin(app, close, () => eventsSince(evidenceFile(options), since));
    return app;
  };
}
