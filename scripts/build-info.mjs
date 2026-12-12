/**
 * What a build says about itself in About and Copy Version Info: the commit it
 * was built from, the tag when that commit is a release, whether the tree had
 * uncommitted changes, and the day it was built. Read once per Vite config.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

function git(...args) {
  try {
    return execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000,
    }).trim();
  } catch {
    return '';
  }
}

export function buildInfo() {
  const commit = git('rev-parse', '--short=7', 'HEAD') || (process.env.GITHUB_SHA ?? '').slice(0, 7) || 'unknown';
  const tag = git('describe', '--tags', '--exact-match', 'HEAD')
    || (process.env.GITHUB_REF_TYPE === 'tag' ? process.env.GITHUB_REF_NAME ?? '' : '');
  const dirty = git('status', '--porcelain', '--untracked-files=no') !== '';
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  return { version, commit, tag: tag || null, dirty, date: new Date().toLocaleDateString('sv-SE') };
}
