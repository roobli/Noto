/**
 * What's New's reading of its two sources: the changelog, reduced to each
 * bullet's headline, and the guide's entries, placed in the release their
 * edition shipped in (`GUIDE_RELEASES`). Kept apart from the sheet so it can
 * be held to the real changelog in a test.
 */

import { GUIDE_RELEASES, releaseOfEdition, type GuideEntry } from '../guide/entries';

export interface ChangelogSection {
  readonly added: readonly string[];
  readonly changed: readonly string[];
  readonly fixed: readonly string[];
}

/** A bullet's headline: its bold lead when it has one, else its first sentence, as plain text. */
function headline(bullet: string): string {
  const bold = /^\*\*(.+?)\*\*/.exec(bullet);
  const text = bold ? bold[1]! : bullet.split(/(?<=[.!?])\s/)[0]!;
  return text.replace(/`([^`]*)`/g, '$1').replace(/\*\*|__/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\.$/, '').trim();
}

/** `CHANGELOG.md` by section (`Unreleased`, `0.1.2`, …), each bullet reduced to its headline. */
export function parseChangelog(text: string): Map<string, ChangelogSection> {
  const sections = new Map<string, { added: string[]; changed: string[]; fixed: string[] }>();
  let section: { added: string[]; changed: string[]; fixed: string[] } | null = null;
  let kind: 'added' | 'changed' | 'fixed' | null = null;
  let bullet: string | null = null;
  const flush = () => {
    if (section && kind && bullet) section[kind].push(headline(bullet));
    bullet = null;
  };
  for (const line of text.split(/\r?\n/)) {
    const heading = /^## \[([^\]]+)\]/.exec(line);
    if (heading) {
      flush();
      section = { added: [], changed: [], fixed: [] };
      sections.set(heading[1]!, section);
      kind = null;
      continue;
    }
    const sub = /^### (\w+)/.exec(line);
    if (sub) {
      flush();
      const name = sub[1]!.toLowerCase();
      kind = name === 'added' || name === 'changed' || name === 'fixed' ? name : null;
      continue;
    }
    if (/^- /.test(line)) { flush(); bullet = line.slice(2).trim(); continue; }
    if (bullet !== null && /^\s+\S/.test(line)) bullet += ` ${line.trim()}`;
    else if (line.trim() === '') flush();
  }
  flush();
  return sections;
}

export interface Release {
  /** `null` for what is in this build and not yet released. */
  readonly version: string | null;
  readonly entries: readonly GuideEntry[];
  /** The changelog section that goes with it. */
  readonly log: ChangelogSection | null;
}

export function releasesFrom(entries: readonly GuideEntry[], log: Map<string, ChangelogSection>): Release[] {
  const coming = entries.filter((entry) => releaseOfEdition(entry.since ?? 1) === null);
  const out: Release[] = [];
  if (coming.length > 0 || (log.get('Unreleased')?.added.length ?? 0) > 0) {
    out.push({ version: null, entries: coming, log: log.get('Unreleased') ?? null });
  }
  for (const [, version] of [...GUIDE_RELEASES].reverse()) {
    out.push({
      version,
      entries: entries.filter((entry) => releaseOfEdition(entry.since ?? 1) === version),
      log: log.get(version) ?? null,
    });
  }
  return out;
}

