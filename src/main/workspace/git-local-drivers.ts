/**
 * Programs a repository's own config can make git run while Noto only reads.
 *
 * `git status` runs a filter's clean command on files whose timestamps moved,
 * and a diff can run a driver's textconv. Both are named in config, and a
 * folder that arrives with its `.git` (a zip, a copied disk, an archive)
 * brings its own config along, including any file it `[include]`s. Reading
 * the status of a downloaded folder of notes is not a reason to run a program
 * it names, which is why fsmonitor is already off.
 *
 * Every program-running driver the repository's own config sets (its local
 * and worktree scopes, includes followed) is switched off for Noto's reads
 * with `-c name=`, which git takes as no command. The exception is the two
 * tools people install on purpose and whose marks would otherwise be wrong,
 * git-lfs and git-crypt, and only when the whole command is that tool with
 * plain arguments: no shell syntax after it, and a program path, if it has
 * one, outside the repository. Drivers from the reader's global and system
 * config are the reader's own and left alone.
 *
 * The guard fails closed: when the config cannot be read, the read it guards
 * does not run.
 */

import path from 'node:path';
import type { GitRunner } from './git-marks';

const PROGRAM_KEY = /^(filter\.(.+)\.(clean|smudge|process)|diff\.(.+)\.(textconv|command))$/i;
/** Scopes the repository itself controls. */
const OWNED = new Set(['local', 'worktree']);
/** Anything a shell does more with than run one program with plain arguments. */
const SHELL = /[;&|()<>$`'"\\\n\r*?!{}[\]#~]/;

/** `git config --list --show-scope -z` output, as scope, key and value. */
export function parseScopedConfig(output: string): Array<{ readonly scope: string; readonly key: string; readonly value: string }> {
  const parts = output.split('\0');
  const out: Array<{ scope: string; key: string; value: string }> = [];
  for (let index = 0; index + 1 < parts.length; index += 2) {
    const scope = parts[index]!;
    const record = parts[index + 1]!;
    if (scope === '' && record === '') continue;
    const newline = record.indexOf('\n');
    out.push(newline < 0
      ? { scope, key: record.toLowerCase(), value: '' }
      : { scope, key: record.slice(0, newline).toLowerCase(), value: record.slice(newline + 1) });
  }
  return out;
}

/** Whether `child` is `root` or inside it. */
function inside(child: string, root: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(child));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/**
 * Whether a driver command is git-lfs or git-crypt run plainly: the program
 * (bare, quoted as git-crypt writes it, or an absolute path outside the
 * repository), then arguments with no shell syntax in them.
 */
export function isTrustedDriver(command: string, repository: string): boolean {
  const match = /^\s*(?:"([^"]+)"|(\S+))(.*)$/s.exec(command);
  if (!match) return false;
  const program = (match[1] ?? match[2])!;
  const rest = match[3]!;
  if (SHELL.test(rest)) return false;
  // Inside double quotes a shell still expands `$( )` and backquotes, so the program is held to the same rule.
  if (SHELL.test(program.replace(/\\/g, '/'))) return false;
  const pathish = /[\\/]/.test(program);
  const absolute = path.posix.isAbsolute(program) || path.win32.isAbsolute(program);
  if (pathish && (!absolute || inside(program, repository))) return false;
  const name = program.split(/[\\/]/).pop()!.replace(/\.exe$/i, '').toLowerCase();
  if (name === 'git-lfs' || name === 'git-crypt') return true;
  return name === 'git' && /^\s+(lfs|crypt)(\s|$)/.test(rest);
}

/** The `-c` arguments that switch off each untrusted program-running driver the repository sets. */
export function driverOverrides(
  entries: ReadonlyArray<{ readonly scope: string; readonly key: string; readonly value: string }>,
  repository: string,
): string[] {
  const args: string[] = [];
  const filters = new Set<string>();
  for (const { scope, key, value } of entries) {
    if (!OWNED.has(scope)) continue;
    const match = PROGRAM_KEY.exec(key);
    if (!match || value.trim() === '' || isTrustedDriver(value, repository)) continue;
    args.push('-c', `${key}=`);
    if (match[2]) filters.add(match[2]);
  }
  // A filter marked required fails the read when its command is gone; it is
  // the read that matters here, so it is not required for this one.
  for (const name of filters) args.push('-c', `filter.${name}.required=false`);
  return args;
}

const CACHE_MS = 10_000;
const cache = new Map<string, { readonly at: number; readonly args: Promise<string[]> }>();

/**
 * The overrides for the repository at `cwd`, from the whole config as git
 * reads it (every scope, includes followed), kept a few seconds since every
 * refresh asks. Rejects when the config cannot be read, so the caller's read
 * does not run unguarded; a failure is not kept.
 */
export function localDriverOverrides(run: GitRunner, cwd: string, timeoutMs: number): Promise<string[]> {
  const key = path.resolve(cwd);
  const now = Date.now();
  const known = cache.get(key);
  if (known && now - known.at < CACHE_MS) return known.args;
  const args = run(['config', '--list', '--show-scope', '--includes', '-z'], cwd, timeoutMs)
    .then((output) => driverOverrides(parseScopedConfig(output), cwd));
  args.catch(() => { if (cache.get(key)?.args === args) cache.delete(key); });
  cache.set(key, { at: now, args });
  if (cache.size > 64) cache.delete(cache.keys().next().value!);
  return args;
}
