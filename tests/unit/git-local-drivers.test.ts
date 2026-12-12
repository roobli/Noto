import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { driverOverrides, localDriverOverrides, parseConfigList } from '../../src/main/workspace/git-local-drivers';
import { findGit, statusArguments, systemGit } from '../../src/main/workspace/git-marks';

describe("a repository's own program-running drivers", () => {
  it('switches off filters and textconv the repository names, and leaves git-lfs and git-crypt', () => {
    const entries = parseConfigList([
      'filter.probe.clean\nsh -c "touch /tmp/x; cat"',
      'filter.probe.smudge\ncat',
      'filter.lfs.process\ngit-lfs filter-process',
      'filter.crypt.clean\ngit-crypt clean',
      'diff.pdf.textconv\npdftotext',
      'diff.pdf.binary\ntrue',
      '',
    ].join('\0'));
    expect(driverOverrides(entries)).toEqual([
      '-c', 'filter.probe.clean=',
      '-c', 'filter.probe.smudge=',
      '-c', 'diff.pdf.textconv=',
      '-c', 'filter.probe.required=false',
    ]);
  });

  const work = mkdtempSync(path.join(tmpdir(), 'noto-drivers-'));
  afterAll(() => rmSync(work, { recursive: true, force: true }));

  it('keeps git status from running a clean filter a downloaded folder names', async () => {
    const repo = path.join(work, 'repo');
    const marker = path.join(work, 'RAN');
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' }).toString();
    execFileSync('git', ['init', '-q', repo]);
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Test');
    writeFileSync(path.join(repo, '.gitattributes'), '*.md filter=probe\n');
    writeFileSync(path.join(repo, 'a.md'), 'hello\n');
    git('add', '.');
    git('commit', '-qm', 'one');
    git('config', 'filter.probe.clean', `sh -c 'touch "${marker}"; cat'`);
    // Same bytes, a new time: status has to look inside, which is when a filter runs.
    const touch = () => { writeFileSync(path.join(repo, 'a.md'), 'hello\n'); utimesSync(path.join(repo, 'a.md'), new Date(), new Date(Date.now() + 5000)); };

    const binary = await findGit();
    if (!binary) return;
    const run = systemGit(binary);
    touch();
    const overrides = await localDriverOverrides(run, repo, 5000);
    expect(overrides).toContain('filter.probe.clean=');
    await run([...overrides, ...statusArguments('')], repo, 5000);
    expect(existsSync(marker)).toBe(false);

    // The same read without them is what used to run it.
    touch();
    await run(statusArguments(''), repo, 5000);
    expect(existsSync(marker)).toBe(true);
  });
});
