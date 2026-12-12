/**
 * Programs a repository's own config can make git run while Noto only reads.
 *
 * `git status` runs a filter's clean command on files whose timestamps moved,
 * and a diff runs a driver's textconv. Both are named in config, and a folder
 * that arrives with its `.git` (a zip, a copied disk, an archive) brings its
 * own config along. Reading the status of a downloaded folder of notes is not
 * a reason to run a program it names, which is why fsmonitor is already off.
 *
 * Drivers set in the repository's own config are switched off for Noto's
 * reads with `-c name=`, which git treats as no command. Two tools people
 * install on purpose and whose marks would otherwise be wrong, git-lfs and
 * git-crypt, are left alone, as are drivers from the reader's global and
 * system config, which are the reader's own. Reading config runs nothing.
 */

import type { GitRunner } from './git-marks';

/** Commands left to run: tools a reader installs deliberately. */
const TRUSTED = /^\s*(git[ -]lfs|git[ -]crypt)(\s|$)/;
const PROGRAM_KEY = /^(filter\.(.+)\.(clean|smudge|process)|diff\.(.+)\.(textconv|command))$/i;

/** `git config --null --get-regexp` output, as key and value pairs. */
export function parseConfigList(output: string): Array<readonly [string, string]> {
  const out: Array<readonly [string, string]> = [];
  for (const record of output.split('\0')) {
    if (record.length === 0) continue;
    const newline = record.indexOf('\n');
    out.push(newline < 0 ? [record, ''] : [record.slice(0, newline), record.slice(newline + 1)]);
  }
  return out;
}

/** The `-c` arguments that switch off each untrusted program-running driver in `entries`. */
export function driverOverrides(entries: ReadonlyArray<readonly [string, string]>): string[] {
  const args: string[] = [];
  const filters = new Set<string>();
  for (const [key, value] of entries) {
    const match = PROGRAM_KEY.exec(key);
    if (!match || value.trim() === '' || TRUSTED.test(value)) continue;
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
 * The overrides for the repository at `cwd`, read from its local config and
 * kept for a few seconds, since every refresh of the marks asks.
 */
export function localDriverOverrides(run: GitRunner, cwd: string, timeoutMs: number): Promise<string[]> {
  const now = Date.now();
  const known = cache.get(cwd);
  if (known && now - known.at < CACHE_MS) return known.args;
  const args = run(['config', '--local', '--null', '--get-regexp', '^(filter|diff)\\.'], cwd, timeoutMs)
    .then((output) => driverOverrides(parseConfigList(output)))
    // No local config, or no match: git exits 1, and there is nothing to switch off.
    .catch(() => []);
  cache.set(cwd, { at: now, args });
  if (cache.size > 64) cache.delete(cache.keys().next().value!);
  return args;
}
