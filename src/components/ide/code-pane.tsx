import { useEffect, useMemo, useRef, useState } from "react";
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  drawSelection,
} from "@codemirror/view";
import { EditorState, Compartment, Annotation, type Extension } from "@codemirror/state";
import {
  defaultKeymap,
  historyKeymap,
  indentWithTab,
  temporarilySetTabFocusMode,
} from "@codemirror/commands";
import {
  HighlightStyle,
  syntaxHighlighting,
  bracketMatching,
  foldGutter,
  indentOnInput,
  defaultHighlightStyle,
} from "@codemirror/language";
import { tags as t } from "@lezer/highlight";
import { searchKeymap, highlightSelectionMatches, openSearchPanel } from "@codemirror/search";
import {
  closeBrackets,
  autocompletion,
  closeBracketsKeymap,
  completionKeymap,
} from "@codemirror/autocomplete";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { languageFromPath } from "@/lib/parser/language";
import { useWorkspace } from "@/lib/workspace/store";
import type { FittedEdit } from "@/lib/workspace/fit";
import { editsUnderCheck, hasCodeRange } from "@/lib/workspace/edits";
import { useAccount } from "@/lib/billing/use-account";
import { ghostText } from "@/lib/editor/ghost-text";
import { workspaceComplete } from "@/lib/editor/workspace-complete";
import { toast } from "sonner";
import { applyHeldBecause } from "@/lib/workspace/checks";
import { pressedAgain } from "@/lib/workspace/pressed-again";
import { ApplyOverride } from "@/lib/workspace/apply-override";
import { useCurrentUser } from "@/lib/auth/use-current-user";
import {
  collectMarks,
  lineMarkEffect,
  lineMarkExtension,
  placeMark,
  shownMarks,
} from "@/lib/editor/marks";
import { firstHunkPos, pendingDiff } from "@/lib/editor/pending-diff";
import { gotoImport } from "@/lib/editor/goto-import";
import { tsCompletesHere, tsIntel, type RefactorAsk, type RenameAsk } from "@/lib/editor/ts-intel";
import { RenameBox } from "./rename-box";
import { RefactorMenu } from "./refactor-menu";
import { CodeActions } from "./code-actions";
import { isTsPath } from "@/lib/workspace/tsc-core";
import { applyQuickFix } from "@/lib/workspace/quick-fix";
import { jumpReview } from "@/lib/editor/review-jump";
import { ED, SYN } from "@/lib/editor/theme";
import { historyOf, keepHistory, showFile } from "@/lib/editor/file-history";
import {
  clampSession,
  fileKey,
  loadSession,
  replacedStretch,
  saveSession,
} from "@/lib/editor/session";
import { stickyScroll } from "@/lib/editor/sticky-scroll";
import { minimapScrollTo, moveMinimapSlider, paintMinimap } from "@/lib/editor/minimap";
import { useIdeUi } from "@/lib/ui-store";
import { FileCode } from "lucide-react";

const theme = EditorView.theme(
  {
    "&": {
      backgroundColor: SYN.bg,
      color: SYN.fg,
      height: "100%",
      fontSize: "13px",
    },
    ".cm-scroller": {
      overflow: "auto",
      fontFamily: "var(--font-mono)",
      fontKerning: "none",
      fontVariantLigatures: "none",
      fontFeatureSettings: '"liga" 0, "calt" 0, "kern" 0',
      lineHeight: "1.5",
      tabSize: 2,
    },
    // `--pill`: on a phone Composer lies over the bottom, and the last lines scroll out above it.
    ".cm-content": { caretColor: SYN.caret, padding: "8px 0 calc(8px + var(--pill, 0px))" },
    ".cm-gutters": {
      backgroundColor: SYN.gutter,
      color: SYN.gutterFg,
      border: "none",
      borderRight: `1px solid ${ED.elevated}`,
    },
    ".cm-lineNumbers .cm-gutterElement": {
      minWidth: "2.2rem",
      padding: "0 8px 0 6px",
    },
    ".cm-activeLine": { backgroundColor: SYN.activeLine },
    // The cursor lands on the first changed line, so a deleted line is often the active
    // one: keep its red tint on top of the active-line colour instead of losing it.
    ".cm-activeLine.cm-aperture-del": {
      backgroundImage: "linear-gradient(var(--color-diff-del), var(--color-diff-del))",
    },
    ".cm-activeLineGutter": { backgroundColor: SYN.activeLine, color: ED.activeLineGutter },
    ".cm-cursor": { borderLeftColor: SYN.caret, borderLeftWidth: "2px" },
    ".cm-selectionBackground": { backgroundColor: ED.selectionInactive },
    "&.cm-focused .cm-selectionBackground": { backgroundColor: ED.selection },
    ".cm-selectionMatch": { backgroundColor: ED.wordRead },
    "&.cm-focused .cm-selectionMatch": { backgroundColor: ED.wordRead },
    "&.cm-focused .cm-matchingBracket": {
      backgroundColor: ED.wordWrite,
      outline: `1px solid ${ED.matchBorder}`,
    },
    ".cm-nonmatchingBracket": { color: ED.danger, outline: `1px solid ${ED.danger}` },
    ".cm-foldPlaceholder": {
      background: ED.elevated,
      border: "none",
      color: ED.muted,
    },
    ".cm-tooltip": {
      backgroundColor: ED.elevated,
      border: `1px solid ${ED.border}`,
      color: SYN.fg,
    },
    ".cm-tooltip-autocomplete ul li[aria-selected]": {
      background: ED.paletteFocus,
    },
    ".cm-inlayHint, .cm-aperture-inlay": {
      background: ED.inlayBg,
      color: ED.inlayFg,
      fontStyle: "italic",
      padding: "0 5px",
      borderRadius: "4px",
    },
    ".cm-searchMatch": { backgroundColor: ED.wordRead },
    ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: ED.wordWrite },
    ".cm-panels": {
      backgroundColor: ED.peekBg,
      borderTop: `1px solid ${ED.peekBorder}`,
      color: ED.fg,
    },
    ".cm-lintRange-error": { textDecoration: `underline wavy ${ED.squiggleError}` },
    ".cm-lintRange-warning": { textDecoration: `underline wavy ${ED.squiggleWarn}` },
    ".cm-aperture-checkGutter .cm-gutterElement": {
      width: "10px",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
    },
    ".cm-aperture-check-dot": {
      display: "block",
      width: "7px",
      height: "7px",
      borderRadius: "50%",
      cursor: "pointer",
    },
    ".cm-aperture-check-error": { background: ED.squiggleError },
    ".cm-aperture-check-warning": { background: ED.squiggleWarn },
    ".cm-tooltip.cm-tooltip-hover": { maxWidth: "min(480px, 90vw)" },
    ".cm-aperture-check-tip": {
      padding: "4px 8px",
      fontSize: "12px",
      lineHeight: 1.5,
      whiteSpace: "pre-wrap",
    },
    ".cm-textfield": {
      background: ED.bg,
      border: `1px solid ${ED.border}`,
      color: ED.fg,
      borderRadius: "6px",
      padding: "2px 8px",
      // CodeMirror's own is 70% of the code (9px): the site's smallest text is 12px, a target 24px.
      fontSize: "12px",
      minHeight: "28px",
    },
    ".cm-button": {
      background: ED.elevated,
      border: `1px solid ${ED.border}`,
      color: ED.fg,
      borderRadius: "6px",
      fontSize: "12px",
      minHeight: "28px",
    },
    ".cm-panel.cm-search label": { fontSize: "12px", color: ED.muted },
  },
  { dark: true },
);

const highlight = HighlightStyle.define([
  { tag: t.keyword, color: SYN.keyword },
  { tag: t.controlKeyword, color: SYN.keyword },
  { tag: t.moduleKeyword, color: SYN.keyword },
  { tag: t.comment, color: SYN.comment, fontStyle: "italic" },
  { tag: t.lineComment, color: SYN.comment, fontStyle: "italic" },
  { tag: t.string, color: SYN.string },
  { tag: t.number, color: SYN.number },
  { tag: t.bool, color: SYN.number },
  { tag: t.null, color: SYN.number },
  { tag: t.function(t.variableName), color: SYN.fn },
  { tag: t.function(t.propertyName), color: SYN.fn },
  { tag: t.definition(t.variableName), color: SYN.fn },
  { tag: t.definition(t.function(t.variableName)), color: SYN.fn },
  { tag: t.typeName, color: SYN.type },
  { tag: t.className, color: SYN.type },
  { tag: t.propertyName, color: SYN.property },
  { tag: t.operator, color: SYN.operator },
  { tag: t.punctuation, color: SYN.operator },
  { tag: t.tagName, color: SYN.tag },
  { tag: t.angleBracket, color: SYN.operator },
  { tag: t.attributeName, color: SYN.fn },
  { tag: t.heading, color: SYN.fg, fontWeight: "500" },
  { tag: t.link, color: SYN.keyword },
  { tag: t.url, color: SYN.keyword },
  { tag: t.processingInstruction, color: SYN.comment },
  { tag: t.meta, color: SYN.comment },
  { tag: t.invalid, color: SYN.invalid },
]);

// Markdown, Python, HTML and CSS load the first time a file needs them: about
// 150 KB of the editor's code that a TypeScript project never uses. Until one
// arrives the file shows as plain text.
const lazyLanguages: Record<string, () => Promise<Extension>> = {
  markdown: () => import("@codemirror/lang-markdown").then((m) => m.markdown()),
  python: () => import("@codemirror/lang-python").then((m) => m.python()),
  html: () => import("@codemirror/lang-html").then((m) => m.html()),
  css: () => import("@codemirror/lang-css").then((m) => m.css()),
};
const loadedLanguages = new Map<string, Extension>();

function languageExtension(path: string): Extension {
  const lang = languageFromPath(path);
  if (lang === "typescript") return javascript({ typescript: true, jsx: path.endsWith("x") });
  if (lang === "javascript") return javascript({ jsx: path.endsWith("x") });
  if (lang === "json") return json();
  return loadedLanguages.get(lang) ?? [];
}

/**
 * Loads the path's language if it is a lazy one not loaded yet, and applies it
 * to `view` if `stillShown()` says the editor still shows a file of that language.
 */
function applyLanguageWhenLoaded(
  view: EditorView,
  conf: Compartment,
  path: string,
  stillShown: () => boolean,
) {
  const lang = languageFromPath(path);
  const load = lazyLanguages[lang];
  if (!load || loadedLanguages.has(lang)) return;
  load().then(
    (extension) => {
      loadedLanguages.set(lang, extension);
      if (stillShown()) view.dispatch({ effects: conf.reconfigure(extension) });
    },
    // Offline or a failed chunk: the file stays plain text, which is still editable.
    () => undefined,
  );
}

function languageKey(path: string) {
  const lang = languageFromPath(path);
  return `${lang}:${path.endsWith("x") ? "x" : ""}`;
}

const syncAnn = Annotation.define<boolean>();

/** Keeps the cursor, the scroll position and Ctrl+Z of the file in the editor, which holds `text`. */
function leaveFile(key: number, view: EditorView, text: string) {
  const { anchor, head } = view.state.selection.main;
  saveSession(key, {
    anchor,
    head,
    scrollTop: view.scrollDOM.scrollTop,
    history: keepHistory(view.state, text),
  });
}

export function CodePane() {
  const parentRef = useRef<HTMLDivElement>(null);
  const miniRef = useRef<HTMLDivElement>(null);
  const paintRef = useRef<(() => void) | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const lastValue = useRef("");
  const pathRef = useRef<string | null>(null);
  /** The file in the editor (`fileKey`), 0 for none. Not its path: a rename changes that. */
  const shownRef = useRef(0);
  const symbolsRef = useRef(useWorkspace.getState().symbols);
  const writeFileRef = useRef(useWorkspace.getState().writeFile);
  const setSelectionRef = useRef(useWorkspace.getState().setSelection);
  const applyRef = useRef(useWorkspace.getState().applyEdit);
  const overrideRef = useRef(false);
  const user = useCurrentUser();
  const rejectRef = useRef(useWorkspace.getState().rejectEdit);
  const langConf = useRef(new Compartment()).current;
  const listenerConf = useRef(new Compartment()).current;
  const ghostConf = useRef(new Compartment()).current;
  const diffConf = useRef(new Compartment()).current;
  const wrapConf = useRef(new Compartment()).current;
  const historyConf = useRef(new Compartment()).current;
  const narrowRef = useRef(false);
  const [renameAsk, setRenameAsk] = useState<RenameAsk | null>(null);
  const [refactorAsk, setRefactorAsk] = useState<RefactorAsk | null>(null);
  const scrolledFor = useRef<string | null>(null);
  const jumpedFor = useRef<string | null>(null);
  const langKeyRef = useRef("");
  const ghostOnRef = useRef(false);
  /** The path that was open when a waiting change was last looked at. */
  const openedRef = useRef<string | null>(null);
  const drawnRef = useRef({ edit: null as FittedEdit | null, marks: "" });

  const activePath = useWorkspace((s) => s.activePath);
  const opened = useWorkspace((s) => s.opened);
  const ranged = useWorkspace((s) => hasCodeRange(s.selection));
  const symbols = useWorkspace((s) => s.symbols);
  const value = useWorkspace((s) => (s.activePath ? (s.files[s.activePath] ?? "") : ""));
  const pendingEdit = useWorkspace(
    (s) => editsUnderCheck(s).find((edit) => edit.path === s.activePath) ?? null,
  );
  const writeFile = useWorkspace((s) => s.writeFile);
  const files = useWorkspace((s) => s.files);
  const setSelection = useWorkspace((s) => s.setSelection);
  const applyEdit = useWorkspace((s) => s.applyEdit);
  const rejectEdit = useWorkspace((s) => s.rejectEdit);
  const pendingRef = useRef(pendingEdit);
  const { account } = useAccount();
  const reveal = useIdeUi((s) => s.reveal);
  const findTick = useIdeUi((s) => s.findTick);
  const tscFindings = useIdeUi((s) => s.tscFindings);
  // TypeScript is checking the open file as you type: its underlines replace the light check's line marks.
  const tsLive = useIdeUi((s) => s.typeErrors !== null);
  const tabOn = Boolean(account?.tab) && !pendingEdit;
  symbolsRef.current = symbols;
  writeFileRef.current = writeFile;
  setSelectionRef.current = setSelection;
  applyRef.current = applyEdit;
  overrideRef.current = ApplyOverride.offered(user);
  rejectRef.current = rejectEdit;
  pendingRef.current = pendingEdit;
  const lintMarks = useMemo(() => {
    if (!activePath) return [];
    const staged = pendingEdit?.path === activePath ? pendingEdit.newText : value;
    const staging = pendingEdit?.path === activePath;
    if (!staging && tsLive && isTsPath(activePath)) return [];
    // While a change is staged, real tsc has the last word on its types once it has run.
    const types =
      staging && tscFindings?.after[activePath]
        ? {
            after: tscFindings.after[activePath],
            before: tscFindings.before[activePath] ?? [],
            parse: tscFindings.parse?.[activePath],
          }
        : undefined;
    return collectMarks(
      activePath,
      staged,
      { ...files, [activePath]: staged },
      staging ? files : undefined,
      types,
    );
  }, [activePath, pendingEdit, value, files, tscFindings, tsLive]);

  useEffect(() => {
    if (!parentRef.current || viewRef.current) return;

    shownRef.current = activePath ? fileKey(activePath, opened) : 0;
    const view = new EditorView({
      parent: parentRef.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          // First, so its dots sit left of the line numbers.
          lineMarkExtension(),
          lineNumbers(),
          highlightActiveLine(),
          highlightActiveLineGutter(),
          foldGutter(),
          drawSelection(),
          historyConf.of(historyOf(value, loadSession(shownRef.current)?.history)),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          autocompletion({ activateOnTyping: true }),
          workspaceComplete(
            () => symbolsRef.current,
            () => pathRef.current,
            () => tsCompletesHere(pathRef.current),
          ),
          highlightSelectionMatches({ highlightWordAroundCursor: true }),
          stickyScroll(),
          // The cursor stays above what lies over the bottom of the code (the padding in `theme`).
          EditorView.scrollMargins.of((view) => ({
            bottom: parseFloat(getComputedStyle(view.contentDOM).paddingBottom) || 0,
          })),
          gotoImport(
            () => pathRef.current,
            () => useWorkspace.getState().files,
            (path) => useWorkspace.getState().openFile(path),
          ),
          tsIntel(
            () => pathRef.current,
            () => useWorkspace.getState().files,
            (target) => {
              useWorkspace.getState().openFile(target.path);
              useIdeUi.getState().setReveal(target);
            },
            (message) => toast.info(message, { id: "ts-definition" }),
            setRenameAsk,
            (count) => useIdeUi.setState({ typeErrors: count }),
            applyQuickFix,
            (found) => useIdeUi.getState().openReferences(found),
            setRefactorAsk,
          ),
          keymap.of([
            ...closeBracketsKeymap,
            ...defaultKeymap,
            ...historyKeymap,
            ...searchKeymap,
            ...completionKeymap,
            // Last, so a popup, the search box or a selection takes Escape first. With none of them open,
            // Escape lets the next Tab leave the editor: Tab otherwise indents, and a keyboard
            // user would be stuck inside.
            { key: "Escape", run: temporarilySetTabFocusMode },
            indentWithTab,
          ]),
          // A name for the screen reader, with the way out. The file is read when the editor updates.
          EditorView.contentAttributes.of(() => ({
            // contenteditable is focusable already; saying so with tabindex lets a scanner see the scroller has a focusable child.
            tabindex: "0",
            "aria-label": `${pathRef.current ? `Code editor, ${pathRef.current}` : "Code editor"}. Press Escape, then Tab, to leave the editor.`,
          })),
          theme,
          syntaxHighlighting(highlight),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          langConf.of(languageExtension(activePath ?? "")),
          listenerConf.of(
            EditorView.updateListener.of((update) => {
              if (update.transactions.some((tr) => tr.annotation(syncAnn))) {
                if (update.docChanged) lastValue.current = update.state.doc.toString();
                return;
              }
              if (update.docChanged) {
                const next = update.state.doc.toString();
                lastValue.current = next;
                const path = pathRef.current;
                if (path) writeFileRef.current(path, next);
              }
              if (update.selectionSet) {
                const sel = update.state.selection.main;
                const fromLine = update.state.doc.lineAt(sel.from);
                const text = sel.empty
                  ? fromLine.text
                  : update.state.doc.sliceString(sel.from, sel.to);
                // One that ends where a line begins has nothing of that line.
                const toLine = update.state.doc.lineAt(text.endsWith("\n") ? sel.to - 1 : sel.to);
                const path = pathRef.current;
                if (path) {
                  setSelectionRef.current({
                    path,
                    text,
                    fromLine: fromLine.number,
                    toLine: toLine.number,
                    empty: sel.empty,
                  });
                }
              }
            }),
          ),
          ghostConf.of([]),
          diffConf.of([]),
          wrapConf.of(
            (parentRef.current?.clientWidth ?? 9999) < 480 ||
              languageFromPath(activePath ?? "") === "markdown"
              ? EditorView.lineWrapping
              : [],
          ),
        ],
      }),
    });
    viewRef.current = view;
    lastValue.current = value;
    pathRef.current = activePath;
    langKeyRef.current = languageKey(activePath ?? "");
    narrowRef.current = (parentRef.current?.clientWidth ?? 9999) < 480;
    const mountedKey = langKeyRef.current;
    applyLanguageWhenLoaded(
      view,
      langConf,
      activePath ?? "",
      () => viewRef.current === view && langKeyRef.current === mountedKey,
    );
    return () => {
      if (shownRef.current) leaveFile(shownRef.current, view, lastValue.current);
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const parent = parentRef.current;
    if (!parent) return;
    const apply = (width: number) => {
      const narrow = width > 0 && width < 480;
      if (narrowRef.current === narrow) return;
      narrowRef.current = narrow;
      const view = viewRef.current;
      if (!view) return;
      const path = pathRef.current ?? "";
      view.dispatch({
        effects: wrapConf.reconfigure(
          narrow || languageFromPath(path) === "markdown" ? EditorView.lineWrapping : [],
        ),
        annotations: syncAnn.of(true),
      });
    };
    apply(parent.clientWidth);
    const observer = new ResizeObserver((entries) => apply(entries[0]?.contentRect.width ?? 0));
    observer.observe(parent);
    return () => observer.disconnect();
  }, [wrapConf]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (ghostOnRef.current === tabOn) return;
    ghostOnRef.current = tabOn;
    view.dispatch({
      effects: ghostConf.reconfigure(tabOn ? ghostText(() => pathRef.current) : []),
      annotations: syncAnn.of(true),
    });
  }, [tabOn, ghostConf]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || !activePath) return;
    const key = fileKey(activePath, opened);
    const switched = shownRef.current !== key;
    if (switched && shownRef.current) leaveFile(shownRef.current, view, lastValue.current);
    shownRef.current = key;
    pathRef.current = activePath;
    const nextLang = languageKey(activePath);
    const langChanged = langKeyRef.current !== nextLang;
    if (langChanged) {
      langKeyRef.current = nextLang;
      applyLanguageWhenLoaded(
        view,
        langConf,
        activePath,
        () => viewRef.current === view && langKeyRef.current === nextLang,
      );
    }
    const wrap =
      narrowRef.current || languageFromPath(activePath) === "markdown"
        ? EditorView.lineWrapping
        : [];
    const effects = langChanged
      ? [langConf.reconfigure(languageExtension(activePath)), wrapConf.reconfigure(wrap)]
      : [];
    if (switched || value !== lastValue.current) {
      lastValue.current = value;
      const current = view.state.selection.main;
      const saved = switched ? loadSession(key) : undefined;
      const sel = clampSession(
        saved ?? {
          anchor: switched ? 0 : current.anchor,
          head: switched ? 0 : current.head,
          scrollTop: switched ? 0 : view.scrollDOM.scrollTop,
        },
        value.length,
      );
      const spec = {
        selection: { anchor: sel.anchor, head: sel.head },
        effects,
        annotations: syncAnn.of(true),
      };
      if (switched) {
        const file = { text: value, kept: saved?.history };
        view.dispatch(showFile(view.state, historyConf, file, spec));
      } else {
        const next = view.state.toText(value).toString();
        const { change, place } = replacedStretch(view.state.doc.toString(), next);
        view.dispatch({
          ...spec,
          changes: change,
          selection: { anchor: place(current.anchor), head: place(current.head) },
        });
      }
      // Opened at a line (a search hit, a definition): that line is shown, not the place it was left at.
      if (saved && useIdeUi.getState().reveal?.path !== activePath) {
        requestAnimationFrame(() => {
          if (viewRef.current === view) view.scrollDOM.scrollTop = sel.scrollTop;
        });
      }
      return;
    }
    if (effects.length === 0) return;
    view.dispatch({
      effects,
      annotations: syncAnn.of(true),
    });
  }, [activePath, value, opened, langConf, wrapConf, historyConf]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || !activePath) return;
    const doc = pendingEdit?.path === activePath ? view.state.doc.toString() : value;
    const staged = pendingEdit?.path === activePath ? pendingEdit.newText : doc;
    const shown =
      doc === staged
        ? lintMarks
        : pendingEdit && doc === pendingEdit.oldText
          ? lintMarks.flatMap((mark) => {
              const place = placeMark(pendingEdit.oldText, pendingEdit.newText, mark.line);
              return place && "oldLine" in place ? [{ ...mark, line: place.oldLine }] : [];
            })
          : [];
    view.dispatch({ effects: lineMarkEffect(shown), annotations: syncAnn.of(true) });
    paintRef.current?.();
  }, [lintMarks, pendingEdit, activePath, value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const marks = lintMarks.map((mark) => `${mark.line}:${mark.message}`).join("|");
    const drawn = drawnRef.current;
    if (drawn.edit === pendingEdit && drawn.marks === marks) return;
    drawnRef.current = { edit: pendingEdit, marks };
    view.dispatch({
      effects: diffConf.reconfigure(
        pendingDiff(
          pendingEdit,
          {
            apply: (edit) => {
              if (pressedAgain()) return;
              const held =
                applyHeldBecause(
                  useIdeUi.getState().checkHint?.state,
                  useWorkspace.getState().agentRunning,
                  overrideRef.current,
                ) ??
                (edit.clash
                  ? "Choose which lines to keep first."
                  : edit.notes?.length
                    ? "Send or dismiss notes first."
                    : null);
              if (held) {
                toast(held);
                return;
              }
              applyRef.current(edit);
            },
            reject: (id) => pressedAgain() || rejectRef.current(id),
            keep: () => jumpReview(1),
            drop: (line) => {
              const edit = pendingRef.current;
              if (!edit) return;
              useWorkspace.getState().dropHunkAt(edit.id, line);
              jumpReview(1);
            },
          },
          lintMarks,
        ),
      ),
      annotations: syncAnn.of(true),
    });
  }, [pendingEdit, lintMarks, diffConf]);

  useEffect(() => {
    if (!pendingEdit) {
      jumpedFor.current = null;
      return;
    }
    if (jumpedFor.current === pendingEdit.id) return;
    jumpedFor.current = pendingEdit.id;
    const ui = useIdeUi.getState();
    if (ui.mobilePane !== "editor") ui.setMobilePane("editor");
  }, [pendingEdit]);

  useEffect(() => {
    const view = viewRef.current;
    const host = miniRef.current;
    if (!view || !host || !activePath) return;
    const scroller = view.scrollDOM;
    const paint = () => {
      if (!host.clientWidth) return;
      paintMinimap(
        host,
        view.state.doc,
        scroller.scrollTop,
        scroller.clientHeight,
        scroller.scrollHeight,
        shownMarks(view.state),
      );
    };
    const scroll = () =>
      moveMinimapSlider(host, scroller.scrollTop, scroller.clientHeight, scroller.scrollHeight);
    paintRef.current = paint;
    paint();
    scroller.addEventListener("scroll", scroll, { passive: true });
    const ro = new ResizeObserver(paint);
    ro.observe(scroller);
    ro.observe(host);
    return () => {
      scroller.removeEventListener("scroll", scroll);
      ro.disconnect();
      if (paintRef.current === paint) paintRef.current = null;
    };
  }, [activePath]);

  useEffect(() => {
    const wasOpen = openedRef.current === activePath;
    openedRef.current = activePath;
    if (!pendingEdit) {
      scrolledFor.current = null;
      return;
    }
    if (pendingEdit.id === scrolledFor.current) return;
    const id = pendingEdit.id;
    // It came for the file the person is typing in: the cursor stays where they are.
    if (wasOpen && pendingEdit.carried) {
      scrolledFor.current = id;
      return;
    }
    const timer = window.setTimeout(() => {
      const live = viewRef.current;
      if (!live) return;
      const still = editsUnderCheck(useWorkspace.getState()).find((edit) => edit.id === id);
      if (!still) return;
      const pos = firstHunkPos(still, live.state.doc.lines, (n) => live.state.doc.line(n).from);
      if (pos == null) return;
      scrolledFor.current = id;
      live.dispatch({
        selection: { anchor: pos },
        effects: EditorView.scrollIntoView(pos, { y: "start", yMargin: 36 }),
        annotations: syncAnn.of(true),
      });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [pendingEdit, activePath]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || !reveal || reveal.path !== activePath) return;
    const line = view.state.doc.line(Math.min(Math.max(1, reveal.line), view.state.doc.lines));
    // A search hit selects its match; a line alone puts the cursor at its start.
    const from = Math.min(line.from + (reveal.col ?? 0), line.to);
    const to = reveal.endLine
      ? view.state.doc.line(Math.min(Math.max(reveal.line, reveal.endLine), view.state.doc.lines))
          .to
      : Math.min(from + (reveal.length ?? 0), line.to);
    view.dispatch({
      selection: { anchor: from, head: to },
      effects: EditorView.scrollIntoView(from, { y: "center" }),
      annotations: syncAnn.of(true),
    });
    // A search hit hands over to the code, so typing edits the match.
    if (reveal.length || reveal.endLine) view.focus();
    useIdeUi.getState().setReveal(null);
  }, [reveal, activePath]);

  useEffect(() => {
    if (!findTick) return;
    const view = viewRef.current;
    if (view) openSearchPanel(view);
  }, [findTick]);

  return (
    <div className="editor-stage relative flex h-full min-h-0 bg-bg">
      {!activePath && (
        <div className="flex h-full flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-muted">
          <FileCode className="size-8 text-subtle" strokeWidth={1.4} />
          <div>
            <p className="text-sm font-medium text-fg">Open a file to start</p>
            <p className="mt-1 max-w-xs text-sm text-pretty text-muted">
              Click a file on the left. Or ask Composer on the right — it plans first, then waits.
            </p>
          </div>
        </div>
      )}
      <div ref={parentRef} className={activePath ? "h-full min-h-0 min-w-0 flex-1" : "hidden"} />
      {activePath && !ranged && (
        // No F2 on a touch screen: its keyboard-only actions as a button, by the code. With code
        // selected, the selection bar under it has the same menu (selection-actions.tsx).
        <CodeActions
          view={() => viewRef.current}
          className="absolute right-3 bottom-3 z-20 hidden max-md:grid pointer-coarse:grid"
        />
      )}
      {refactorAsk && (
        <RefactorMenu
          ask={refactorAsk}
          onClose={() => {
            setRefactorAsk(null);
            viewRef.current?.focus();
          }}
        />
      )}
      {renameAsk && (
        <RenameBox
          ask={renameAsk}
          onClose={() => {
            setRenameAsk(null);
            viewRef.current?.focus();
          }}
        />
      )}
      {activePath ? (
        <div
          ref={miniRef}
          className="aperture-minimap hidden h-full w-10 shrink-0 cursor-pointer border-l border-border md:block"
          aria-hidden="true"
          onPointerDown={(e) => {
            const view = viewRef.current;
            const host = miniRef.current;
            if (!view || !host) return;
            view.scrollDOM.scrollTop = minimapScrollTo(
              host,
              e.clientY,
              view.scrollDOM.scrollHeight,
            );
          }}
        />
      ) : null}
    </div>
  );
}

// Share the editor chunk with the selection toolbar without loading it in Composer.
export { CodeActions };
