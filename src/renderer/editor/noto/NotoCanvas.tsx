/**
 * The writing surface.
 *
 * A thin React wrapper: ProseMirror owns the DOM inside the host element, so
 * React must never re-render into it. The editor is rebuilt only when the
 * document revision changes, which is why `revisionId` is the sole dependency.
 */

import { useEffect, useLayoutEffect, useRef } from 'react';
import { documentDirOf } from './image-source';
import type { NotoDocumentWire, NotoTransaction } from '../../../shared/markdown/v3/contracts';
import { NotoEditor, type InsertedImage } from './NotoEditor';
import { parseDocumentSpans } from './parse-document';
import { blockSpansFromWire, type BlockSpan } from '../../../shared/markdown/v3/blocks';
import {
  resolveDeferredOpenSpans,
} from '../../../shared/markdown/v3/roobli-md-adapter';
import type { DocumentCount } from './word-count';
import type { KeyRemap } from '../../../shared/shortcuts/bindings';

export interface NotoCanvasProps {
  readonly document: NotoDocumentWire;
  readonly mac: boolean;
  readonly smartQuotes?: boolean;
  readonly smartDashes?: boolean;
  readonly smartEllipsis?: boolean;
  readonly spellCheck?: boolean;
  /** Where the document lives, so its relative images know where to start. */
  readonly documentPath: string | null;
  readonly remoteImages?: boolean;
  readonly webEmbeds?: boolean;
  /** Chords switched off in the Shortcuts pane, which the editor's keys ignore. */
  readonly disabledShortcuts?: readonly string[];
  /** The keys the reader moved, which the editor answers to instead. */
  readonly movedKeys?: KeyRemap;
  /** Keep the line being written at the middle of the window. */
  readonly typewriterMode?: boolean;
  /** Close a bracket or a quote as it is opened. */
  readonly autoPair?: boolean;
  /** Append a check date when a task is ticked. */
  readonly todoCheckTime?: boolean;
  readonly markHighlight?: boolean;
  readonly markSuperscript?: boolean;
  readonly markSubscript?: boolean;
  /** The top level block the caret is in, when it changes. */
  readonly onActiveBlockChanged?: (index: number) => void;
  readonly onDirtyChange: (dirty: boolean) => void;
  readonly onDocumentChanged?: () => void;
  readonly onFollowWikiLink?: (target: string) => void;
  readonly onNoteMarkAction?: (key: string, action: string) => void;
  readonly onPassageHistory?: (text: string) => void;
  readonly inGit?: () => boolean;
  readonly onWikiTrigger?: () => void;
  readonly onFollowLink?: (href: string) => void;
  readonly onDropNote?: (file: File) => void;
  readonly onCountChanged?: (count: DocumentCount) => void;
  readonly onReady: (editor: NotoEditor) => void;
  readonly onTeardown: (editor: NotoEditor) => void;
  readonly onError: (message: string) => void;
  /** Writes pasted picture bytes and answers with the reference to insert. */
  readonly onWriteImage?: (bytes: Uint8Array) => Promise<InsertedImage | null>;
  /** Command and a bracket, when the caret is not in a list to indent. */
  readonly onWidthStep?: (direction: 1 | -1) => void;
}

export function NotoCanvas({
  document,
  mac,
  smartQuotes,
  smartDashes,
  smartEllipsis,
  spellCheck,
  documentPath,
  remoteImages,
  webEmbeds,
  disabledShortcuts,
  movedKeys,
  typewriterMode,
  autoPair,
  todoCheckTime,
  markHighlight,
  markSuperscript,
  markSubscript,
  onActiveBlockChanged,
  onDirtyChange,
  onDocumentChanged,
  onFollowWikiLink,
  onNoteMarkAction,
  onPassageHistory,
  inGit,
  onWikiTrigger,
  onFollowLink,
  onDropNote,
  onCountChanged,
  onReady,
  onTeardown,
  onError,
  onWriteImage,
  onWidthStep,
}: NotoCanvasProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<NotoEditor | null>(null);
  // The settings as of this render. An editor finishes building after an
  // await, by which time a setting may have changed again; it reads this
  // rather than what the building effect captured when it began.
  const settingsNow = useRef({
    smartQuotes, smartDashes, smartEllipsis, spellCheck, remoteImages, webEmbeds, typewriterMode, autoPair,
    todoCheckTime, disabledShortcuts, movedKeys, markHighlight, markSuperscript, markSubscript,
  });
  settingsNow.current = {
    smartQuotes, smartDashes, smartEllipsis, spellCheck, remoteImages, webEmbeds, typewriterMode, autoPair,
    todoCheckTime, disabledShortcuts, movedKeys, markHighlight, markSuperscript, markSubscript,
  };

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let cancelled = false;
    let editor: NotoEditor | null = null;

    void (async () => {
      // Prefer mdast nodes main already sent on the wire (skips the second
      // micromark pass). Fall back to the Worker when nodes are null, which is
      // the incremental-save reply shape; open and reload carry nodes.
      let spans: readonly BlockSpan[];
      let deferredRemainderFrom: number | null = null;
      try {
        spans = blockSpansFromWire(document) ?? await parseDocumentSpans(document.text);
        // Flagged lazy open: main shipped structural stand-ins. Enrich a
        // first-paint window with one range dialect parse (not N×), mount,
        // then fill the remainder after the first frame.
        const prepared = resolveDeferredOpenSpans(spans, document.text, {
          deferred: document.nodesEnrichment === 'deferred',
        });
        spans = prepared.spans;
        deferredRemainderFrom = prepared.remainderFrom;
      } catch (error) {
        if (!cancelled) {
          onError(error instanceof Error ? error.message : 'The editor failed to start.');
        }
        return;
      }
      if (cancelled) return;

      try {
        editor = new NotoEditor(host, document, {
          mac,
          smartQuotes,
          smartDashes,
          smartEllipsis,
          spellCheck,
          images: { documentDir: documentDirOf(documentPath), remote: remoteImages ?? true, embeds: webEmbeds ?? false },
          onActiveBlockChanged,
          onDirtyChange,
          onDocumentChanged,
          onFollowWikiLink,
          onNoteMarkAction,
          onPassageHistory,
          inGit,
          onWikiTrigger,
          onFollowLink,
          onDropNote,
          onCountChanged,
          onError,
          onWriteImage,
          onWidthStep,
        }, spans);
      } catch (error) {
        if (!cancelled) {
          onError(error instanceof Error ? error.message : 'The editor failed to start.');
        }
        return;
      }

      if (cancelled) {
        editor.destroy();
        return;
      }

      editorRef.current = editor;
      // The settings effect below ran before this editor existed, so the
      // editor starts from the settings as they are now rather than from its
      // own defaults: a note opened with auto-pairing off pairs nothing.
      editor.applySettings(settingsNow.current);
      onReady(editor);

      if (deferredRemainderFrom !== null) {
        editor.beginDeferredViewportEnrich(
          spans,
          deferredRemainderFrom,
          (message) => {
            if (!cancelled) onError(message);
          },
        );
      }
    })();

    return () => {
      cancelled = true;
      const current = editor;
      editorRef.current = null;
      if (current) {
        onTeardown(current);
        current.destroy();
      }
    };
    // Only a different document rebuilds the editor.
    //
    // Not the revision. Every save produces a new revision, so keying on it
    // tore down the editor each time the user pressed save, taking their undo
    // history, selection and scroll position with it. A new revision of the
    // same document is applied in place by `commit`, which is what that method
    // is for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [document.documentId]);

  // Settings reach the running editor rather than rebuilding it, so changing a
  // preference never costs the user their undo history or cursor.
  useEffect(() => {
    editorRef.current?.applySettings({
      smartQuotes, smartDashes, smartEllipsis, spellCheck, remoteImages, webEmbeds, typewriterMode, autoPair,
      todoCheckTime, disabledShortcuts, movedKeys,
      markHighlight, markSuperscript, markSubscript,
    });
  }, [smartQuotes, smartDashes, smartEllipsis, spellCheck, remoteImages, webEmbeds, typewriterMode, autoPair, todoCheckTime, disabledShortcuts, movedKeys, markHighlight, markSuperscript, markSubscript]);

  return <div ref={hostRef} className="noto-editor-host" data-testid="noto-editor" />;
}

export type { NotoTransaction };
