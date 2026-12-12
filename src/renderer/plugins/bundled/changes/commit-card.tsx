/**
 * The commit the Changes page is on, and the way to the others.
 *
 * The message is shown as it was written: its subject, then its body with
 * the line breaks it has, nothing rendered as Markdown. Only a conventional
 * prefix (`fix:`, `feat(scope):`) is set a shade lighter, so the words after
 * it lead. A long body folds after three lines. Above it, where this commit
 * sits (3 of 128), with steps to the next older and newer ones and a list of
 * those around it to jump to by name.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { GitScopeAnswer } from '../../slots';
import { GIT_SCOPE_BACK_MAX } from '../../../../shared/workspace/v1/contracts';

/** "today 08:00", "yesterday 08:00", "Mon 08:00", "Dec 10", "Dec 10, 2025". */
export function commitWhen(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const day = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const days = Math.round((day(now) - day(date)) / 86_400_000);
  if (days === 0) return `today ${time}`;
  if (days === 1) return `yesterday ${time}`;
  if (days > 1 && days < 7) return `${date.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`;
  if (date.getFullYear() === now.getFullYear()) return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** The same, shorter, for a list: "07:35", "yesterday", "Mon", "Dec 1", "2025". */
export function commitWhenShort(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const day = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const days = Math.round((day(now) - day(date)) / 86_400_000);
  if (days === 0) return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (days === 1) return 'yesterday';
  if (days > 1 && days < 7) return date.toLocaleDateString(undefined, { weekday: 'short' });
  if (date.getFullYear() === now.getFullYear()) return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return String(date.getFullYear());
}

export function commitWhenFull(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'short' });
}

/** A subject split at its conventional prefix, if it has one: `fix(tree): ` and the rest. */
export function subjectParts(subject: string): { readonly prefix: string; readonly rest: string } {
  const match = /^([a-z][a-z0-9-]*(?:\([^)\n]{1,40}\))?!?:\s+)(.+)$/i.exec(subject);
  return match ? { prefix: match[1]!, rest: match[2]! } : { prefix: '', rest: subject };
}

/**
 * Whether a commit older than `back` is known to exist: the answer for `back`
 * says so, or the commits read round an earlier one list it. Keys pressed
 * faster than git answers go only as far as that.
 */
export function olderExists(answer: GitScopeAnswer | null, back: number): boolean {
  if (!answer || back >= GIT_SCOPE_BACK_MAX) return false;
  if (answer.back === back) return answer.more;
  return answer.nearby.some((entry) => entry.back === back + 1);
}

/** Lines of a body shown before it folds. */
const BODY_LINES = 3;

function Chevron({ way }: { readonly way: 'older' | 'newer' }) {
  return (
    <svg className="glyph" viewBox="0 0 16 16" aria-hidden="true">
      <path d={way === 'older' ? 'M9.75 4.25 6 8l3.75 3.75' : 'M6.25 4.25 10 8l-3.75 3.75'} />
    </svg>
  );
}

export function CommitCard({ answer, back, pending = false, where, onBack, copy }: {
  readonly answer: GitScopeAnswer;
  readonly back: number;
  /** Another commit is being read; this one stays, dimmed, until it comes. */
  readonly pending?: boolean;
  /** The folder the commits are counted in, when the tree is focused on one. */
  readonly where: string | null;
  readonly onBack: (back: number) => void;
  readonly copy: (text: string) => Promise<boolean>;
}) {
  const commit = answer.commit!;
  const [listOpen, setListOpen] = useState(false);
  const [bodyOpen, setBodyOpen] = useState(false);
  const [copied, setCopied] = useState<'no' | 'yes' | 'refused'>('no');
  const [cursor, setCursor] = useState(back);
  const list = useRef<HTMLUListElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  useEffect(() => { setBodyOpen(false); setCopied('no'); setCursor(back); }, [commit.hash, back]);
  // "Copied" says it once and goes back to the hash.
  useEffect(() => {
    if (copied === 'no') return undefined;
    const timer = window.setTimeout(() => setCopied('no'), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const listId = `commit-list-${commit.hash.slice(0, 12)}`;
  const canOlder = olderExists(answer, back);
  useLayoutEffect(() => {
    if (!listOpen) return;
    list.current?.querySelector<HTMLElement>(`[data-back="${cursor}"]`)?.focus();
  }, [listOpen, cursor]);

  const { prefix, rest } = subjectParts(commit.subject);
  const bodyLines = useMemo(() => commit.body.split('\n'), [commit.body]);
  const folds = bodyLines.length > BODY_LINES || commit.body.length > 240;
  const position = answer.total !== null
    ? `${back + 1} of ${answer.total.toLocaleString('en')}`
    : back === 0 ? 'Newest' : `${back + 1} back`;
  const nearby = answer.nearby;
  const oldest = nearby.length > 0 ? nearby[nearby.length - 1]!.back : back;
  const newest = nearby.length > 0 ? nearby[0]!.back : back;

  const pick = (to: number) => {
    setListOpen(false);
    onBack(to);
    opener.current?.focus();
  };
  const onListKey = (event: KeyboardEvent<HTMLUListElement>) => {
    const index = nearby.findIndex((entry) => entry.back === cursor);
    if (event.key === 'ArrowDown') { event.preventDefault(); setCursor(nearby[Math.min(nearby.length - 1, index + 1)]?.back ?? cursor); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setCursor(nearby[Math.max(0, index - 1)]?.back ?? cursor); }
    else if (event.key === 'Enter') { event.preventDefault(); pick(cursor); }
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setListOpen(false); opener.current?.focus(); }
    // Keys the page answers ([ ], 1 to 4) are not for the list.
    event.stopPropagation();
  };

  return (
    <section className={pending ? 'commit-card is-pending' : 'commit-card'} data-testid="changes-commit"
      aria-label={`Commit ${commit.short}`} aria-busy={pending || undefined}>
      <div className="commit-nav">
        {/* aria-disabled, not disabled: an arrow that runs out keeps the focus, so [ and ] still reach the page. */}
        <button type="button" className="icon-button commit-step" aria-label="Older commit" title="Older commit ([)"
          data-testid="changes-commit-older" aria-disabled={!canOlder}
          onClick={() => { if (canOlder) onBack(back + 1); }}>
          <Chevron way="older" />
        </button>
        <button ref={opener} type="button" className="commit-position" data-testid="changes-commit-position"
          aria-expanded={listOpen} aria-haspopup="listbox" aria-controls={listOpen ? listId : undefined} title="Commits around this one"
          onClick={() => setListOpen((open) => !open)}>
          <span>{position}</span>
          {where && <span className="commit-where"> in {where}</span>}
          <svg className="commit-caret" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 4 5 6.5 7.5 4" /></svg>
        </button>
        <button type="button" className="icon-button commit-step" aria-label="Newer commit" title="Newer commit (])"
          data-testid="changes-commit-newer" aria-disabled={back === 0}
          onClick={() => { if (back > 0) onBack(back - 1); }}>
          <Chevron way="newer" />
        </button>
      </div>

      {listOpen && (
        <ul ref={list} id={listId} className="commit-list" role="listbox" aria-label="Commits" data-testid="changes-commit-list" onKeyDown={onListKey}>
          {newest > 0 && (
            <li role="presentation"><button type="button" className="commit-list-more" tabIndex={-1} onClick={() => pick(Math.max(0, newest - 1))}>Newer…</button></li>
          )}
          {nearby.map((entry) => {
            const parts = subjectParts(entry.subject);
            return (
              <li key={entry.back} role="presentation">
                <button type="button" role="option" aria-selected={entry.back === back} data-back={entry.back}
                  tabIndex={entry.back === cursor ? 0 : -1}
                  className={entry.back === back ? 'commit-list-row is-current' : 'commit-list-row'}
                  title={`${entry.short} · ${entry.subject}`} onClick={() => pick(entry.back)}>
                  <i aria-hidden="true" />
                  <span className="commit-list-subject">{parts.prefix && <span className="commit-prefix">{parts.prefix}</span>}{parts.rest}</span>
                  <span className="commit-list-when" title={commitWhenFull(entry.date)}>{commitWhenShort(entry.date)}</span>
                </button>
              </li>
            );
          })}
          {answer.total !== null && oldest + 1 < answer.total && oldest < GIT_SCOPE_BACK_MAX && (
            <li role="presentation"><button type="button" className="commit-list-more" tabIndex={-1} onClick={() => pick(oldest + 1)}>Older…</button></li>
          )}
        </ul>
      )}

      <p className="commit-subject" data-testid="changes-commit-subject" title={commit.subject}>
        {prefix && <span className="commit-prefix">{prefix}</span>}{rest}
      </p>
      {commit.body && (
        <div className={bodyOpen || !folds ? 'commit-body' : 'commit-body is-folded'} data-testid="changes-commit-body">
          <p>{commit.body}</p>
          {folds && (
            <button type="button" className="commit-body-toggle" onClick={() => setBodyOpen((open) => !open)}>
              {bodyOpen ? 'Fold' : `Show all ${bodyLines.length} lines`}
            </button>
          )}
        </div>
      )}
      {/* When and who on the left, which may shorten; the hash on the right, whole. */}
      <p className="commit-meta">
        <span className="commit-who">
          <time dateTime={commit.date} title={commitWhenFull(commit.date)}>{commitWhen(commit.date)}</time>
          {' · '}{commit.author}
          {commit.merge && <span className="commit-tag" title="A merge: what it changed is read against its first parent">merge</span>}
          {commit.parent === null && <span className="commit-tag">first commit</span>}
        </span>
        <button type="button" className="commit-hash" data-testid="changes-commit-hash" title={`${commit.hash}. Copy it`}
          aria-live="polite" onClick={() => { void copy(commit.hash).then((done) => setCopied(done ? 'yes' : 'refused')); }}>
          {copied === 'yes' ? 'Copied' : copied === 'refused' ? 'Could not copy' : commit.short}
        </button>
      </p>
    </section>
  );
}
