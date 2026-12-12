/**
 * Changes: what changed in the open folder, at the scope the reader asks.
 *
 * The file tree marks changed notes where they sit, which answers "is this
 * note changed". This answers "what did I change": every changed note in one
 * short tree, the view `git status` gives in a terminal. Two questions, so
 * two controls: what is not committed yet (all of it, the staged part, or the
 * rest), or what a commit did, stepping back through history. Pressing a note
 * opens it with its diff at that scope over the page; a deleted note, which
 * has no file to open, opens the diff alone. Read only: nothing here stages
 * or commits.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CSSProperties, KeyboardEvent } from 'react';
import type { DiffAction, DiffRequest, GitScope, GitScopeAnswer, RailPageHost } from '../../slots';
import { FileGlyph, FolderGlyph, GitMark, sizeTreeGuides } from '../../ui-kit';
import { changeCounts, changeTree, type ChangeNode } from './tree';
import { CommitCard, commitWhen, olderExists } from './commit-card';
import { GIT_SCOPE_BACK_MAX } from '../../../../shared/workspace/v1/contracts';
import { copyText } from '../../../clipboard-text';

const WORDS = { modified: 'Changed', new: 'New', deleted: 'Deleted' } as const;
const SCOPE_WORDS: Readonly<Record<GitScope, string>> = {
  all: 'Uncommitted', staged: 'Staged', unstaged: 'Unstaged', commit: 'Commits',
};
const SCOPES: readonly GitScope[] = ['all', 'staged', 'unstaged', 'commit'];
const SCOPE_KEYS: Readonly<Record<string, GitScope>> = { 1: 'all', 2: 'staged', 3: 'unstaged', 4: 'commit' };
/** How long the marks must stay still before git is read again. */
const REREAD_MS = 250;

/** What a row says beyond its name: lines added and removed, and whether it is part staged. */
interface RowFacts {
  readonly added: number | null;
  readonly removed: number | null;
  readonly half: boolean;
}

function Stat({ facts }: { facts: RowFacts | undefined }) {
  if (!facts || (facts.added === null && facts.removed === null)) return null;
  return (
    <span className="changes-stat" aria-label={`${facts.added ?? 0} lines added, ${facts.removed ?? 0} removed`}>
      {facts.added ? <span className="is-added">+{facts.added}</span> : null}
      {facts.removed ? <span className="is-removed">−{facts.removed}</span> : null}
    </span>
  );
}

function Level({ nodes, depth, active, folded, facts, onFold, onOpen, onMenu }: {
  nodes: readonly ChangeNode[];
  depth: number;
  active: string | null;
  folded: ReadonlySet<string>;
  facts: ReadonlyMap<string, RowFacts>;
  onFold: (key: string) => void;
  onOpen: (path: string, deleted: boolean) => void;
  onMenu: (path: string, kind: 'file' | 'directory') => void;
}) {
  return (
    <div className={depth === 0 ? 'tree-level is-root' : 'tree-level'} style={{ '--tree-depth': depth } as CSSProperties}>
      {nodes.map((node) => {
        if (node.kind === 'folder') {
          const open = !folded.has(node.key);
          return (
            <div className="tree-node" key={node.key}>
              <button type="button" className="tree-row tree-directory" data-testid="changes-folder" data-depth={depth}
                title={node.name} aria-expanded={open} onClick={() => onFold(node.key)}
                // A chain of folders is one row, and its menu is the last folder's: where its notes are.
                onContextMenu={(event) => { event.preventDefault(); onMenu(node.path, 'directory'); }}>
                <span className="tree-leading">
                  <span className={open ? 'tree-twisty tree-twisty-open' : 'tree-twisty'} aria-hidden="true" />
                  <FolderGlyph />
                </span>
                <span className="tree-name">{node.name}</span>
              </button>
              {open && <Level nodes={node.children} depth={depth + 1} active={active} folded={folded} facts={facts} onFold={onFold} onOpen={onOpen} onMenu={onMenu} />}
            </div>
          );
        }
        const isActive = node.path === active;
        const deleted = node.change === 'deleted';
        const about = facts.get(node.path);
        return (
          <div className={isActive ? 'tree-node tree-node-active' : 'tree-node'} key={node.path}>
            <button type="button"
              className={`tree-row tree-file${isActive ? ' tree-file-active' : ''}${deleted ? ' changes-deleted' : ''}`}
              data-testid="changes-file" data-path={node.path} data-change={node.change}
              data-half={about?.half ? 'true' : undefined}
              title={`${node.name}, ${WORDS[node.change]}${about?.half ? ', part staged' : ''}`}
              aria-current={isActive ? 'true' : undefined}
              onClick={() => onOpen(node.path, deleted)}
              // The same menu as the row in the file tree. A deleted note has no file for it to act on.
              onContextMenu={(event) => { event.preventDefault(); if (!deleted) onMenu(node.path, 'file'); }}>
              <span className="tree-leading">
                <span className="tree-twisty tree-twisty-blank" aria-hidden="true" />
                <FileGlyph />
              </span>
              <span className="tree-name">{node.name}</span>
              <Stat facts={about} />
              {deleted ? <span className="changes-deleted-mark" aria-hidden="true" />
                : about?.half ? <span className="changes-half-mark" aria-hidden="true" /> : <GitMark kind={node.change} />}
              {deleted && <span className="tree-git-words">, {WORDS.deleted}</span>}
            </button>
          </div>
        );
      })}
    </div>
  );
}

const baseName = (target: string) => target.split(/[\\/]/).filter(Boolean).pop() ?? target;

export function ChangesPage({ host }: { host: RailPageHost }) {
  const where = useSyncExternalStore(host.subscribe, () => {
    const scope = host.scope();
    return `${host.folder() ?? ''}\0${host.activeNote() ?? ''}\0${scope.focus ?? ''}\0${scope.wide ? 'wide' : ''}`;
  });
  const [root, active, focus, wide] = where.split('\0') as [string, string, string, string];
  const git = host.git;
  const marks = useSyncExternalStore(git ? git.subscribe : () => () => {}, () => (git ? git.current() : null));
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
  const onFold = useCallback((key: string) => setFolded((current) => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  }), []);
  const onMenu = useCallback((path: string, kind: 'file' | 'directory') => host.showFileMenu(path, kind), [host]);

  const [scope, setScope] = useState<GitScope>('all');
  const [back, setBack] = useState(0);
  const current = marks && root && marks.root === root ? marks : null;
  const repository = current?.repository === true;

  // The uncommitted answer always, for the counts beside each scope and the
  // lines of each row; the chosen scope's own when it is another. Asked
  // again whenever the marks move, which is whenever git's view changed.
  const [uncommitted, setUncommitted] = useState<GitScopeAnswer | null>(null);
  const askedRef = useRef('');
  const [chosen, setChosen] = useState<GitScopeAnswer | null>(null);
  /** The scope and step whose read git refused, so the page says so instead of waiting for ever. */
  const [refused, setRefused] = useState<string | null>(null);
  // The marks move on every save; a burst of them is read once, a moment
  // after it settles, rather than once each.
  useEffect(() => {
    if (!git || !repository) { setUncommitted(null); return undefined; }
    let live = true;
    const timer = window.setTimeout(() => {
      void git.scope('all', 0).then((answer) => { if (live) setUncommitted(answer); });
    }, REREAD_MS);
    return () => { live = false; window.clearTimeout(timer); };
  }, [git, repository, current]);
  useEffect(() => {
    if (!git || !repository || scope === 'all') { setChosen(null); return undefined; }
    let live = true;
    // A scope or commit the reader picked is read at once; only a move of the marks waits.
    const asked = `${scope}:${back}`;
    const wait = askedRef.current === asked ? REREAD_MS : 0;
    askedRef.current = asked;
    const timer = window.setTimeout(() => {
      void git.scope(scope, scope === 'commit' ? back : 0).then((answer) => {
        if (!live) return;
        if (answer) { setChosen(answer); setRefused(null); } else setRefused(asked);
      });
    }, wait);
    return () => { live = false; window.clearTimeout(timer); };
  }, [git, repository, current, scope, back]);

  // Inside the folder the tree is focused on, unless widened to the whole
  // vault. Git names files under the folder's real location, so the focus is
  // moved there before it is compared.
  const realRoot = current ? current.realRoot ?? root : root;
  const narrowedTo = focus && !wide && current ? `${realRoot}${focus.slice(root.length)}` : null;
  const inside = useCallback((file: string) => narrowedTo === null
    || file.startsWith(`${narrowedTo}/`) || file.startsWith(`${narrowedTo}\\`), [narrowedTo]);

  // The rows: the marks at once for the uncommitted scope (the answer with
  // lines follows), and the chosen scope's answer for the others.
  const answer = scope === 'all' ? (uncommitted?.state === 'ok' ? uncommitted : null)
    : chosen && chosen.scope === scope && (scope !== 'commit' || chosen.back === back) ? chosen : null;
  const rows = useMemo((): ReadonlyArray<readonly [string, 'modified' | 'new' | 'deleted']> => {
    if (answer) return answer.files.filter((file) => inside(file.path)).map((file) => [file.path, file.change] as const);
    if (scope === 'all' && current) return current.files.filter(([file]) => inside(file));
    return [];
  }, [answer, scope, current, inside]);
  const facts = useMemo(() => {
    const map = new Map<string, RowFacts>();
    for (const file of answer?.files ?? []) {
      map.set(file.path, { added: file.added, removed: file.removed, half: scope === 'all' && file.staged && file.unstaged });
    }
    return map;
  }, [answer, scope]);
  const tree = useMemo(() => (current ? changeTree(narrowedTo ?? realRoot, rows) : []), [current, narrowedTo, realRoot, rows]);
  const counts = useMemo(() => changeCounts(rows), [rows]);
  const scopeCounts = useMemo(() => {
    const files = uncommitted?.state === 'ok' ? uncommitted.files.filter((file) => inside(file.path)) : null;
    return {
      all: files ? files.length : current ? current.files.filter(([file]) => inside(file)).length : null,
      staged: files ? files.filter((file) => file.staged).length : null,
      unstaged: files ? files.filter((file) => file.unstaged).length : null,
    };
  }, [uncommitted, current, inside]);

  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (body.current) sizeTreeGuides(body.current);
  }, [tree, folded]);

  /*
   * The diff over the page, at a scope. Its bar has the four scopes, and
   * Older and Newer for a commit, so the comparison can change without
   * leaving the note. Read from refs, since its buttons outlive this render.
   */
  const state = useRef({ scope, back });
  state.current = { scope, back };
  const showDiff = useCallback(async (filePath: string, at: GitScope, steps: number): Promise<void> => {
    if (!git) return;
    const [texts, about] = await Promise.all([
      git.scopeTexts(filePath, at, steps),
      at === 'commit' ? git.scope('commit', steps) : Promise.resolve(null),
    ]);
    if (!texts) return;
    const commit = about?.commit ?? null;
    const go = (scopeTo: GitScope, stepsTo: number) => {
      setScope(scopeTo);
      setBack(stepsTo);
      void showDiff(filePath, scopeTo, stepsTo);
    };
    const actions: DiffAction[] = SCOPES.map((one, index) => ({
      id: `scope-${one}`,
      label: SCOPE_WORDS[one],
      title: `${SCOPE_WORDS[one]} (${index + 1})`,
      pressed: one === at,
      group: 'view' as const,
      run: () => go(one, one === 'commit' ? (at === 'commit' ? steps : 0) : 0),
    }));
    if (at === 'commit') {
      actions.push(
        { id: 'older', label: 'Older', title: 'The commit before ([)', group: 'older', ...(about?.more && steps < GIT_SCOPE_BACK_MAX ? {} : { unavailable: 'No older commit touched this folder' }), run: () => go('commit', steps + 1) },
        { id: 'newer', label: 'Newer', title: 'The commit after (])', group: 'newer', ...(steps > 0 ? {} : { unavailable: 'This is the newest commit' }), run: () => go('commit', steps - 1) },
      );
    }
    const scopeLine = at === 'commit'
      ? (commit ? `${commit.short} · ${commit.subject} · ${commitWhen(commit.date)}` : 'No commit that far back')
      : SCOPE_WORDS[at];
    const position = at === 'commit' && commit
      ? (about?.total !== null && about?.total !== undefined ? `${steps + 1} of ${about.total.toLocaleString('en')}` : `${steps + 1} back`)
      : undefined;
    const request: DiffRequest = {
      title: baseName(filePath),
      detail: texts.found ? scopeLine : `${scopeLine} · no change to this note here`,
      before: { label: texts.beforeLabel || SCOPE_WORDS[at], text: texts.before ?? '' },
      after: { label: texts.afterLabel || SCOPE_WORDS[at], text: texts.after ?? (texts.found ? '' : texts.before ?? '') },
      actions,
      ...(position ? { position } : {}),
      keys: { 1: 'scope-all', 2: 'scope-staged', 3: 'scope-unstaged', 4: 'scope-commit', ...(at === 'commit' ? { '[': 'older', ']': 'newer' } : {}) },
    };
    host.showDiff(request);
  }, [git, host]);

  // A note pressed is opened first, and its diff shown once it is in front:
  // the diff view closes when the note in front changes.
  const waiting = useRef<string | null>(null);
  const onOpen = useCallback((filePath: string, deleted: boolean) => {
    const { scope: at, back: steps } = state.current;
    if (deleted || host.activeNote() === filePath) {
      void showDiff(filePath, at, at === 'commit' ? steps : 0);
      return;
    }
    waiting.current = filePath;
    host.openNote(filePath);
  }, [host, showDiff]);
  useEffect(() => {
    const filePath = waiting.current;
    if (filePath === null || active !== filePath) return;
    waiting.current = null;
    const { scope: at, back: steps } = state.current;
    void showDiff(filePath, at, at === 'commit' ? steps : 0);
  }, [active, showDiff]);

  // A scope that takes away the control holding the keys (the uncommitted
  // row goes when the commit is chosen) hands them to the axis, which is
  // always there, so 1 to 4 and [ ] keep working.
  const page = useRef<HTMLDivElement>(null);
  const keepKeys = useRef(false);
  const pick = useCallback((next: GitScope) => {
    keepKeys.current = page.current?.contains(document.activeElement) === true;
    setScope(next);
    if (next !== 'commit') setBack(0);
  }, []);
  /** A step to another commit, which keeps the keys with the page while the card is read again. */
  const stepTo = useCallback((to: number) => {
    keepKeys.current = page.current?.contains(document.activeElement) === true;
    setBack(Math.max(0, Math.min(GIT_SCOPE_BACK_MAX, to)));
  }, []);
  useLayoutEffect(() => {
    if (!keepKeys.current) return;
    keepKeys.current = false;
    const holder = page.current;
    if (!holder || holder.contains(document.activeElement)) return;
    holder.querySelector<HTMLElement>(scope === 'commit' ? '[data-testid="changes-axis-commit"]' : '[data-testid="changes-axis-uncommitted"]')?.focus();
  }, [scope, back]);
  const onKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const next = SCOPE_KEYS[event.key];
    if (next) { event.preventDefault(); pick(next); return; }
    if (state.current.scope !== 'commit') return;
    if (event.key === '[' && olderExists(chosen, state.current.back)) { event.preventDefault(); setBack((steps) => Math.min(GIT_SCOPE_BACK_MAX, steps + 1)); }
    if (event.key === ']' && state.current.back > 0) { event.preventDefault(); setBack((steps) => Math.max(0, steps - 1)); }
  }, [chosen, pick]);

  // Stepped past the oldest commit (a key pressed again while the last read
  // was on its way): back to the oldest one there is.
  useEffect(() => {
    if (scope !== 'commit' || !chosen || chosen.scope !== 'commit' || chosen.back !== back) return;
    if (chosen.commit === null && back > 0) {
      const oldest = chosen.nearby.length > 0 ? chosen.nearby[chosen.nearby.length - 1]!.back : back - 1;
      setBack(Math.max(0, Math.min(back - 1, oldest)));
    }
  }, [chosen, scope, back]);

  if (!root) return <p className="rail-empty">Open a folder to see what changed in it.</p>;
  if (!git) return <p className="rail-empty">Changes needs to read git.</p>;
  if (!current || !repository) {
    return <p className="rail-empty" data-testid="changes-not-git">This folder is not in git, or git could not be read.</p>;
  }

  const focusName = focus ? baseName(focus) : '';
  // The scope, when the tree is focused: the folder, or the whole vault, and
  // a press (or Alt-Command-A) changes between them.
  const total = scope === 'all' && uncommitted?.state !== 'ok' ? current.files.length : (answer?.files.length ?? 0);
  const scopeLine = focus ? (
    <p className="changes-scope" data-testid="changes-scope">
      <button type="button" className={wide ? 'scope-chip is-whole' : 'scope-chip'} data-testid="changes-scope-chip"
        title={wide ? `Back to ${focusName}` : `${focus}. Look in the whole vault`}
        onClick={() => host.setScopeWide(!wide)}>
        {wide ? 'Whole vault' : focusName}
      </button>
      <span>{wide ? `${total} changed` : `${rows.length} of ${total}`}</span>
    </p>
  ) : null;

  // Two questions, as tabs: what is not committed yet, and what each commit did.
  const axis = (
    <div className="noto-tabs changes-axis" role="group" aria-label="Compare" data-testid="changes-axis">
      <button type="button" className="noto-tab" aria-pressed={scope !== 'commit'} data-testid="changes-axis-uncommitted"
        title="What is not committed yet (1)" onClick={() => pick('all')}>Uncommitted</button>
      <button type="button" className="noto-tab" aria-pressed={scope === 'commit'} data-testid="changes-axis-commit"
        title="What each commit did, newest first (4, then [ and ])" onClick={() => pick('commit')}>Commits</button>
    </div>
  );
  const sub = scope !== 'commit' ? (
    <div className="noto-filters changes-sub" role="group" aria-label="Which uncommitted changes" data-testid="changes-sub">
      {(['all', 'staged', 'unstaged'] as const).map((one, index) => (
        <button key={one} type="button" className="noto-filter" aria-pressed={scope === one} data-testid={`changes-scope-${one}`}
          title={`${one === 'all' ? 'Everything not committed' : one === 'staged' ? 'Staged for the next commit' : 'Not staged'} (${index + 1})`}
          onClick={() => pick(one)}>
          {one === 'all' ? 'All' : SCOPE_WORDS[one]}<span className="noto-count">{scopeCounts[one] ?? '·'}</span>
        </button>
      ))}
    </div>
  ) : null;
  const commit = scope === 'commit' ? answer?.commit ?? null : null;
  // While the next commit is read, the one before stays on the card, dimmed, so it does not jump.
  const shown = scope === 'commit' ? (answer ?? (chosen?.scope === 'commit' && chosen.commit ? chosen : null)) : null;
  const commitHead = scope === 'commit' && shown ? (
    shown.commit ? (
      <CommitCard answer={shown} back={shown.back} pending={shown !== answer} where={narrowedTo !== null ? focusName : null}
        onBack={stepTo} copy={copyText} />
    ) : <p className="rail-empty">{back > 0 ? 'No older commit touched this folder.' : 'No commit has touched this folder yet.'}</p>
  ) : null;

  const summary = [
    counts.modified ? `${counts.modified} changed` : '',
    counts.new ? `${counts.new} new` : '',
    counts.deleted ? `${counts.deleted} deleted` : '',
  ].filter(Boolean).join(' · ');
  const failed = scope !== 'all' && answer === null && refused === `${scope}:${scope === 'commit' ? back : 0}`;
  const loading = scope !== 'all' && answer === null && !failed;
  const empty = failed ? 'Git could not answer for this view. Try another, or come back to it.'
    : loading ? 'Reading git…'
    : scope === 'staged' ? (narrowedTo !== null ? `Nothing staged in ${focusName}.` : 'Nothing is staged.')
      : scope === 'unstaged' ? (narrowedTo !== null ? `Nothing unstaged in ${focusName}.` : 'Nothing is unstaged.')
        : scope === 'commit' ? (commit ? `That commit changed nothing${narrowedTo !== null ? ` in ${focusName}` : ' here'}.` : '')
          : narrowedTo !== null && current.files.length > 0 ? `Nothing has changed in ${focusName}.` : 'Nothing has changed since the last commit.';
  return (
    <div className="changes-page" data-testid="changes-page" data-scope={scope} onKeyDown={onKeyDown} ref={page}>
      {scopeLine}
      {axis}
      {sub}
      {commitHead}
      {tree.length === 0 ? (
        empty ? <p className="rail-empty" data-testid="changes-empty">{empty}</p> : null
      ) : (
        <>
          <p className="changes-summary" data-testid="changes-summary">{summary}</p>
          <div className="changes-body" ref={body}>
            <Level nodes={tree} depth={0} active={active || null} folded={folded} facts={facts} onFold={onFold} onOpen={onOpen} onMenu={onMenu} />
          </div>
        </>
      )}
    </div>
  );
}
