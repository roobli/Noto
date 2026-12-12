import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, _electron as electron } from '@playwright/test';
import { packagedExecutable } from './packaged-app';

const resultRoot = path.join(process.cwd(), 'test-results', 'quit');

/*
 * Playwright's close asks Electron to quit and then waits, with no limit,
 * for the process to end. On 2026-12-07 a Windows run waited 90 seconds for
 * a Noto that had begun to quit and never ended. Whatever stops a quit, a
 * throw on the way or something that keeps holding it, the process has to
 * end, and the evidence has to say what happened.
 */
test.describe('quitting', () => {
  test.setTimeout(60_000);

  for (const fault of ['throw', 'hold'] as const) {
    test(`ends when the quit ${fault === 'throw' ? 'throws on the way' : 'is held and never goes on'}`, async () => {
      const workspace = path.join(resultRoot, fault);
      await rm(workspace, { recursive: true, force: true });
      await mkdir(path.join(workspace, 'user-data'), { recursive: true });
      const file = path.join(workspace, 'note.md');
      await writeFile(file, '# Quit\n\nHere.\n', 'utf8');
      const app = await electron.launch({
        executablePath: packagedExecutable(),
        args: [`--user-data-dir=${path.join(workspace, 'user-data')}`, `--open=${file}`],
        env: { ...process.env, NOTO_E2E_QUIT_FAULT: fault, NOTO_E2E_QUIT_DEADLINE_MS: '3000' },
      });
      const page = await app.firstWindow();
      await page.waitForSelector('[data-testid="noto-editor"]', { state: 'visible', timeout: 30_000 });

      const started = Date.now();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const ended = await Promise.race([
        app.close().then(() => true),
        new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), 20_000); }),
      ]);
      clearTimeout(timer);
      if (!ended) app.process().kill('SIGKILL');
      expect(ended, 'Noto was still running 20 seconds after it was asked to quit').toBe(true);
      expect(Date.now() - started).toBeLessThan(15_000);

      const evidence = await readFile(path.join(workspace, 'user-data', 'evidence', 'main.ndjson'), 'utf8');
      const events = evidence.split('\n').filter(Boolean).map((line) => JSON.parse(line) as { event: string });
      const names = events.map((entry) => entry.event);
      expect(names).toContain('quit_started');
      if (fault === 'throw') expect(names).toContain('quit_error');
      if (fault === 'hold') expect(names).toContain('quit_stalled');
    });
  }
});
