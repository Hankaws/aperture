import { useEffect } from "react";
import {
  EDITOR_LIMITS,
  fileWindow,
  findPath,
  type EditorContext,
  type EditorFile,
  type EditorPeek,
  type EditorProblem,
} from "@/lib/bot/editor-context";
import type { CodeRef } from "@/lib/bot/code-refs";
import type { ComposerStatus } from "@/lib/bot/composer-status";
import { useSummon } from "@/lib/bot/summon-store";
import { withoutQuoted } from "@/lib/security/hidden-in";
import { isSecretPath, redactSecrets } from "@/lib/security/redact";
import { useIdeUi } from "@/lib/ui-store";
import { activeCopyOf, dropNote, openCopyIds } from "@/lib/workspace/copies";
import { editsUnderCheck, listPendingEdits, shownSelection } from "@/lib/workspace/edits";
import { collectImports, resolveSpecifier } from "@/lib/workspace/module-graph";
import { useWorkspace } from "@/lib/workspace/store";

/** TypeScript has this long to say what is wrong with the file, or the message goes without. */
const PROBLEMS_MS = 2500;
const CHECKED = /\.(?:[cm]?[jt]sx?)$/i;

type Workspace = ReturnType<typeof useWorkspace.getState>;

function openPath(ws: Workspace): string | null {
  return ws.activePath && ws.files[ws.activePath] !== undefined ? ws.activePath : null;
}

function selectionIn(ws: Workspace, path: string | null) {
  const sel = ws.selection;
  return sel && path && sel.path === path && !sel.empty ? sel : null;
}

/** The project's files the open one imports that go along with it: small ones, never a secret. */
function importsOf(ws: Workspace, path: string | null): string[] {
  if (!path || !CHECKED.test(path) || isSecretPath(path)) return [];
  const found: string[] = [];
  for (const ref of collectImports(path, ws.files[path] ?? "")) {
    const hit = resolveSpecifier(path, ref.spec, ws.files);
    if (hit.kind !== "file" || hit.path === path || found.includes(hit.path)) continue;
    if (isSecretPath(hit.path) || (ws.files[hit.path] ?? "").length > EDITOR_LIMITS.importFile)
      continue;
    found.push(hit.path);
    if (found.length >= EDITOR_LIMITS.imports) break;
  }
  return found;
}

function peekOf(ws: Workspace): EditorPeek {
  const path = openPath(ws);
  const sel = selectionIn(ws, path);
  return {
    project: ws.name,
    path,
    selection: sel ? { fromLine: sel.fromLine, toLine: sel.toLine } : null,
    imports: importsOf(ws, path).length,
  };
}

/** A file as the bot may read it, with its lines where they are. Hidden first and then cut. */
const shownFile = (ws: Workspace, path: string) =>
  redactSecrets(ws.files[path] ?? "", path, { keepLines: true });

/** The other files that go: those asked for first, then the imports, within the limits. */
function otherFiles(
  ws: Workspace,
  path: string | null,
  asked: string[],
): { extra: EditorFile[]; missing: string[] } {
  const all = Object.keys(ws.files);
  const extra: EditorFile[] = [];
  const missing: string[] = [];
  let total = 0;
  const add = (at: string, why: EditorFile["why"]) => {
    if (at === path || extra.some((f) => f.path === at)) return;
    if (extra.length >= EDITOR_LIMITS.extra || total >= EDITOR_LIMITS.extraTotal) return;
    const text = shownFile(ws, at).slice(
      0,
      Math.min(EDITOR_LIMITS.extraFile, EDITOR_LIMITS.extraTotal - total),
    );
    total += text.length;
    extra.push({ path: at, text, why });
  };
  for (const want of asked) {
    const at = findPath(want, all);
    if (!at) missing.push(want);
    else if (isSecretPath(at)) missing.push(`${at} (it holds secrets)`);
    else add(at, "asked");
  }
  for (const at of importsOf(ws, path)) add(at, "import");
  return { extra, missing: missing.slice(0, EDITOR_LIMITS.extra) };
}

/** 1-based line of an offset in the text. */
function lineAt(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

async function problemsIn(ws: Workspace, path: string, text: string): Promise<EditorProblem[]> {
  if (!CHECKED.test(path)) return [];
  const { tsProblems } = await import("@/lib/workspace/tsc");
  const control = new AbortController();
  const timer = window.setTimeout(() => control.abort(), PROBLEMS_MS);
  try {
    const found = await tsProblems(ws.files, path, text, control.signal);
    const shown = withoutQuoted(text, path);
    return (found ?? []).slice(0, EDITOR_LIMITS.problems).map((p) => ({
      line: lineAt(text, p.start),
      message: shown(p.message),
      severity: p.severity,
    }));
  } catch {
    return [];
  } finally {
    window.clearTimeout(timer);
  }
}

/** What the editor shows now, for the summoned bot: never a secret file's text, nor a key or password in another. */
async function editorContext(asked: string[] = []): Promise<EditorContext> {
  const ws = useWorkspace.getState();
  const path = openPath(ws);
  const secret = path ? isSecretPath(path) : false;
  const text = path && !secret ? ws.files[path]! : "";
  const sel = secret ? null : selectionIn(ws, path);
  const shown = fileWindow(path && !secret ? shownFile(ws, path) : "", sel);
  return {
    project: ws.name,
    files: Object.keys(ws.files).length,
    path,
    text: shown.text,
    fromLine: shown.fromLine,
    lines: path ? (ws.files[path] ?? "").split("\n").length : 0,
    selection: sel
      ? {
          fromLine: sel.fromLine,
          toLine: sel.toLine,
          text: shownSelection(text, sel).slice(0, EDITOR_LIMITS.selection),
        }
      : null,
    problems: path && !secret ? await problemsIn(ws, path, text) : [],
    tree: Object.keys(ws.files).sort().slice(0, EDITOR_LIMITS.tree),
    ...otherFiles(ws, path, asked),
  };
}

/** Opens a place an answer names: the file, at its line, the lines picked out. */
function openRef(ref: CodeRef): (() => void) | null {
  const ws = useWorkspace.getState();
  const path = findPath(ref.path, Object.keys(ws.files));
  if (!path) return null;
  return () => {
    const now = useWorkspace.getState();
    const text = now.files[path];
    if (text === undefined) return;
    const lines = text.split("\n").length;
    const line = Math.min(Math.max(ref.line ?? 1, 1), lines);
    now.openFile(path);
    // The lines named are picked out; a file alone opens at its top.
    useIdeUi.getState().setReveal({
      path,
      line,
      ...(ref.line ? { endLine: Math.min(Math.max(ref.endLine ?? line, line), lines) } : {}),
    });
    useIdeUi.getState().setMobilePane("editor");
    // On a phone the bot covers the editor: it steps aside to show the code.
    if (window.matchMedia("(max-width: 639px)").matches) useSummon.getState().setOpen(false);
  };
}

/** The change Composer was asked for in these words, with what the editor sent itself about it. */
function changeFor(task: string | null, messages: Workspace["messages"]) {
  const asked = messages.map((m) => m.role === "user" && m.content === task).lastIndexOf(true);
  if (asked < 0) return [];
  const after = messages.slice(asked + 1);
  const next = after.findIndex((m) => m.role === "user" && !m.automatic);
  return after.slice(0, next < 0 ? undefined : next).flatMap((m) => m.edits ?? []);
}

/** The copy that change waits on. Undefined when nothing of it waits. */
function copyFor(edits: ReturnType<typeof changeFor>): string | null | undefined {
  const waits = edits.find((edit) => edit.status === "pending");
  return waits && (waits.copyId ?? null);
}

/** What Composer is doing now, for the change the bot handed it. Another change that waits is none of its business. */
export function composerOf(
  ws: Workspace,
  ui: ReturnType<typeof useIdeUi.getState>,
  handed: string | null,
): ComposerStatus {
  const change = changeFor(handed, ws.messages);
  const on = copyFor(change);
  const shown = activeCopyOf(openCopyIds(listPendingEdits(ws.messages)), ws.activeCopyId);
  const staged = on !== undefined && on === shown ? editsUnderCheck(ws) : [];
  const reply = [...ws.messages].reverse().find((m) => m.role === "assistant" && m.content.trim());
  const first =
    reply?.content
      .trim()
      .split("\n")[0]
      ?.replace(/^#+\s*/, "") ?? null;
  return {
    running: ws.agentRunning,
    replies: ws.messages.filter((m) => m.role === "assistant").length,
    staged: staged.map((edit) => edit.path),
    aside: on !== undefined && on !== shown,
    ended:
      change.length === 0 || on !== undefined
        ? null
        : change.some((edit) => edit.status === "applied")
          ? "applied"
          : "discarded",
    drops: staged.length > 0 ? dropNote(ws) : null,
    notes: staged.filter((edit) => (edit.notes?.length ?? 0) > 0).length,
    choices: staged.filter((edit) => edit.clash).length,
    checks: ui.checkHint?.state ?? null,
    detail: ui.checkHint?.state === "failed" ? (ui.checkHint.detail ?? null) : null,
    latest: first ? (first.length > 160 ? `${first.slice(0, 159)}…` : first) : null,
    blocked: ui.handoffBlocked,
    picture: ui.checkHint?.picture ?? null,
  };
}

/** Composer, in front, with the change the bot handed it: on a phone the bot steps aside for it. */
function showComposer() {
  const ws = useWorkspace.getState();
  const on = copyFor(changeFor(useSummon.getState().handed, ws.messages));
  if (on !== undefined) ws.setActiveCopy(on);
  useIdeUi.setState({ chatOpen: true, mobilePane: "agent" });
  if (window.matchMedia("(max-width: 639px)").matches) useSummon.getState().setOpen(false);
}

/**
 * Lends the summoned bot (Ctrl/⌘+J) the editor while it is open: what it
 * shows, and Composer, which takes the changes the bot hands it. The bot
 * stays open and follows the change to the person's Apply.
 */
export function useSummonBridge() {
  useEffect(() => {
    const summon = useSummon.getState();
    summon.setEditor({
      context: editorContext,
      toComposer: (instruction) => {
        useSummon.setState({ handed: instruction.trim() });
        useIdeUi.getState().handToComposer(instruction);
      },
      open: openRef,
      // Apply refuses quietly when the checks no longer match the change: say so.
      apply: () => useWorkspace.getState().applyAllPending(),
      discard: () => useWorkspace.getState().rejectAllPending(),
      showComposer,
    });
    let last = "";
    let seen: unknown[] = [];
    const note = (ws: Workspace) => {
      // Composer streaming changes the store many times a second: only what the peek reads counts.
      const now = [ws.name, ws.activePath, ws.selection, ws.files];
      if (now.every((v, i) => v === seen[i])) return;
      seen = now;
      const peek = peekOf(ws);
      const key = JSON.stringify(peek);
      if (key === last) return;
      last = key;
      useSummon.getState().setPeek(peek);
    };
    let lastComposer = "";
    let followed: unknown[] = [];
    const follow = () => {
      const ws = useWorkspace.getState();
      const ui = useIdeUi.getState();
      const { handed } = useSummon.getState();
      // Only what the status reads: the rest of both stores changes far more often.
      const now = [
        handed,
        ws.messages,
        ws.copies,
        ws.activeCopyId,
        ws.files,
        ws.agentRunning,
        ui.checkHint,
        ui.handoffBlocked,
      ];
      if (now.every((v, i) => v === followed[i])) return;
      followed = now;
      const status = composerOf(ws, ui, handed);
      const key = JSON.stringify(status);
      if (key === lastComposer) return;
      lastComposer = key;
      useSummon.getState().setComposer(status);
    };
    note(useWorkspace.getState());
    follow();
    const stops = [
      useWorkspace.subscribe(note),
      useWorkspace.subscribe(follow),
      useIdeUi.subscribe(follow),
    ];
    return () => {
      for (const stop of stops) stop();
      useSummon.getState().setEditor(null);
    };
  }, []);
}
