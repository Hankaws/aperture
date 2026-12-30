import { closedPermissions } from "../acp/permission.ts";
import { savedCalls } from "../mcp/call.ts";
import { parseSandboxApproval } from "../sandbox/approval.ts";
import { figuresFrom } from "../agent/figures.ts";
import { parseBackgroundMemoryReceipts, parseMemoryReceipt } from "../agent/memory-receipt.ts";
import { safeRelPath } from "../security/redact.ts";
import { diffStats } from "../agent/apply-edit.ts";
import { savedChat } from "./board.ts";
import { MAX_CHECKPOINTS } from "./checkpoint.ts";
import { editsAfterRevert } from "./commits.ts";
import { changesIn, withChanges, type Hunk } from "./merge3.ts";
import type { Step } from "./take-back.ts";
import type { ChatMessage, Checkpoint, DiffNote, LocalCommit, ProposedEdit } from "./types";

const EDIT_STATUS = new Set(["pending", "applied", "rejected"]);
const NOTE_TYPE = new Set(["eq", "add", "del"]);

/** Keep only real files. A non-string or a huge file is dropped instead of crashing the editor. */
export function validFiles(value: unknown): Record<string, string> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const out: Record<string, string> = {};
  for (const [rawPath, content] of Object.entries(value)) {
    const path = safeRelPath(rawPath);
    if (!path || typeof content !== "string") continue;
    if (content.length > 2_000_000) continue;
    out[path] = content;
    if (Object.keys(out).length >= 500) break;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** An intentionally empty account project is not an invalid import. */
export function validWorkspaceFiles(
  value: unknown,
  projectId: unknown,
): Record<string, string> | null {
  if (
    typeof projectId === "string" &&
    /^prj_[a-zA-Z0-9_-]{1,64}$/.test(projectId) &&
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === 0
  )
    return {};
  return validFiles(value);
}

function validNote(value: unknown): DiffNote | null {
  if (!value || typeof value !== "object") return null;
  const note = value as DiffNote;
  if (
    typeof note.id !== "string" ||
    typeof note.excerpt !== "string" ||
    typeof note.text !== "string"
  )
    return null;
  if (!NOTE_TYPE.has(note.type)) return null;
  const confidence =
    typeof note.confidence === "number" && note.confidence >= 0 && note.confidence <= 1
      ? note.confidence
      : undefined;
  return {
    id: note.id,
    excerpt: note.excerpt,
    type: note.type,
    text: note.text,
    ...(confidence !== undefined ? { confidence } : {}),
  };
}

function validEdit(value: unknown): ProposedEdit | null {
  if (!value || typeof value !== "object") return null;
  const edit = value as ProposedEdit;
  const path = safeRelPath(edit.path);
  if (typeof edit.id !== "string" || !path) return null;
  if (
    typeof edit.oldText !== "string" ||
    typeof edit.newText !== "string" ||
    typeof edit.description !== "string"
  ) {
    return null;
  }
  if (!EDIT_STATUS.has(edit.status)) return null;
  // A pending edit applies its newText: one saved without it could only empty the file.
  if (edit.trimmed === true && edit.status === "pending") return null;
  const notes = Array.isArray(edit.notes)
    ? edit.notes.map(validNote).filter((note) => note !== null)
    : undefined;
  const movedFrom = typeof edit.movedFrom === "string" && safeRelPath(edit.movedFrom);
  return {
    id: edit.id,
    path,
    oldText: edit.oldText,
    newText: edit.newText,
    description: edit.description,
    status: edit.status,
    ...(notes && notes.length > 0 ? { notes } : {}),
    ...(edit.reviewed === true ? { reviewed: true } : {}),
    ...(typeof edit.copyId === "string" ? { copyId: edit.copyId } : {}),
    ...(edit.deleted === true ? { deleted: true } : {}),
    ...(movedFrom ? { movedFrom } : {}),
    ...(edit.trimmed === true ? { trimmed: true as const } : {}),
    ...(validStats(edit.stats)
      ? { stats: { added: edit.stats!.added, removed: edit.stats!.removed } }
      : {}),
  };
}

function validStats(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const { added, removed } = value as Record<string, unknown>;
  return (
    Number.isInteger(added) &&
    Number.isInteger(removed) &&
    (added as number) >= 0 &&
    (removed as number) >= 0
  );
}

/** Counts per edit object: edits in the state are replaced, never changed, and a save runs at every pause. */
const statsOf = new WeakMap<ProposedEdit, { added: number; removed: number }>();

function countsOf(edit: ProposedEdit): { added: number; removed: number } {
  let stats = statsOf.get(edit);
  if (!stats) {
    stats = diffStats(edit.oldText, edit.newText);
    statsOf.set(edit, stats);
  }
  return stats;
}

/**
 * Messages as this browser saves them: a finished edit keeps its line counts
 * but not its two copies of the file, which grew the save past the storage
 * quota. Pending edits, and the ones reverting the latest commit would stage
 * again, stay whole. An outside agent's request keeps no way to answer it, and
 * a settled tool call keeps the start of what it sent.
 */
export function trimHistory(
  messages: ChatMessage[],
  commits: Array<Pick<LocalCommit, "paths" | "messageId" | "editIds" | "rejectedIds">>,
): ChatMessage[] {
  const last = commits[commits.length - 1];
  return withoutOldImages(messages).map((saved) => {
    const message =
      saved.permissions || saved.mcpCalls
        ? {
            ...saved,
            permissions: closedPermissions(saved.permissions),
            mcpCalls: savedCalls(saved.mcpCalls),
          }
        : saved;
    const edits = message.edits;
    if (!edits?.length) return message;
    const back = last ? editsAfterRevert(edits, last, message.id) : edits;
    let changed = false;
    const next = edits.map((edit, i) => {
      const keep = edit.status === "pending" || edit.trimmed || back?.[i]?.status !== edit.status;
      if (keep) return edit;
      changed = true;
      return { ...edit, oldText: "", newText: "", trimmed: true as const, stats: countsOf(edit) };
    });
    return changed ? { ...message, edits: next } : message;
  });
}

/**
 * Images kept whole only on the newest message that has some (and the newest
 * Retry): a few screenshots would fill this browser's storage. Older ones keep
 * their names, so the thread still says they were attached.
 */
export function withoutOldImages(messages: ChatMessage[]): ChatMessage[] {
  const has = (images: ChatMessage["images"]) => images?.some((image) => image.data) ?? false;
  let newest = -1;
  let newestRetry = -1;
  messages.forEach((message, index) => {
    if (has(message.images)) newest = index;
    if (has(message.retry?.images)) newestRetry = index;
  });
  const names = (images: NonNullable<ChatMessage["images"]>) =>
    images.map((image) => ({ ...image, data: "" }));
  return messages.map((message, index) => {
    let next = message;
    if (index !== newest && has(message.images)) next = { ...next, images: names(message.images!) };
    if (index !== newestRetry && next.retry && has(next.retry.images))
      next = { ...next, retry: { ...next.retry, images: undefined } };
    return next;
  });
}

/**
 * Messages the chat can render. A saved blob with a missing field used to
 * throw on load and then throw again on every reload.
 */
export function validMessages(value: unknown): ChatMessage[] {
  if (!Array.isArray(value)) return [];
  const out: ChatMessage[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object") continue;
    const message = row as ChatMessage;
    if (typeof message.id !== "string" || !message.id) continue;
    if (message.role !== "user" && message.role !== "assistant") continue;
    if (typeof message.content !== "string") continue;
    if (typeof message.createdAt !== "number" || !Number.isFinite(message.createdAt)) continue;
    const edits = Array.isArray(message.edits)
      ? message.edits.map(validEdit).filter((edit) => edit !== null)
      : undefined;
    const sandboxApproval = validSandbox(message.sandboxApproval);
    out.push({
      ...message,
      content: message.content,
      edits,
      traces: Array.isArray(message.traces) ? message.traces : undefined,
      plan: Array.isArray(message.plan) ? message.plan : undefined,
      permissions: closedPermissions(message.permissions),
      mcpCalls: savedCalls(message.mcpCalls),
      sandboxApproval,
      figures: figuresFrom(message.figures),
      memoryReceipt:
        message.role === "assistant" && !message.failed
          ? parseMemoryReceipt(message.memoryReceipt)
          : undefined,
      backgroundMemoryReceipts:
        message.role === "assistant" && !message.failed
          ? parseBackgroundMemoryReceipts(message.backgroundMemoryReceipts)
          : undefined,
    });
  }
  return savedChat(out);
}

function validSandbox(value: ChatMessage["sandboxApproval"]): ChatMessage["sandboxApproval"] {
  return parseSandboxApproval(value);
}

/** The lines a step changed, found once for each of its files: a save runs at every pause. */
const changesOf = new WeakMap<object, Map<string, Hunk[] | string>>();

/**
 * A checkpoint or commit as this browser saves it. What it left in a file is `true`
 * where the file still is like that, else the lines it changed: one more copy of
 * every file would fill the storage.
 */
export function savedStep<T extends Step>(step: T, files: Record<string, string>): object {
  const { before, left } = step;
  if (!left) return step;
  const known = changesOf.get(left) ?? new Map<string, Hunk[] | string>();
  changesOf.set(left, known);
  const saved = Object.entries(left).map(([path, text]) => {
    if (text === null || text === files[path]) return [path, text === null ? null : true];
    const was = before[path];
    if (!known.has(path))
      known.set(path, (typeof was === "string" && changesIn(was, text)) || text);
    return [path, known.get(path)];
  });
  return { ...step, left: Object.fromEntries(saved) };
}

/** Changes that fit a text of `count` lines, one after the other. */
function validChanges(value: unknown, count: number): value is Hunk[] {
  if (!Array.isArray(value)) return false;
  let at = 0;
  return value.every((hunk) => {
    if (!hunk || !Number.isInteger(hunk.start) || !Number.isInteger(hunk.end)) return false;
    const fits = at <= hunk.start && hunk.start <= hunk.end && hunk.end <= count;
    at = hunk.end;
    return (
      fits &&
      Array.isArray(hunk.lines) &&
      hunk.lines.every((line: unknown) => typeof line === "string")
    );
  });
}

/** What `savedStep` made of `left`, as texts again. A file it cannot say it for is left out. */
export function validLeft(
  value: unknown,
  before: Step["before"],
  files: Record<string, string>,
): Step["left"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const left: Record<string, string | null> = {};
  for (const [path, saved] of Object.entries(value)) {
    if (!Object.hasOwn(before, path)) continue;
    const was = before[path] ?? null;
    if (saved === null || typeof saved === "string") left[path] = saved;
    else if (saved === true && Object.hasOwn(files, path)) left[path] = files[path]!;
    else if (was !== null && validChanges(saved, was.split("\n").length))
      left[path] = withChanges(was, saved);
  }
  return Object.keys(left).length > 0 ? left : undefined;
}

function validMoved(value: unknown, before: Step["before"]): Step["moved"] {
  if (!Array.isArray(value)) return undefined;
  const known = (path: unknown) => typeof path === "string" && Object.hasOwn(before, path);
  const moved = value.filter(
    (row): row is [string, string] => Array.isArray(row) && known(row[0]) && known(row[1]),
  );
  return moved.length > 0 ? moved.map(([from, to]) => [from, to]) : undefined;
}

export function validCheckpoints(value: unknown, files: Record<string, string>): Checkpoint[] {
  if (!Array.isArray(value)) return [];
  const out: Checkpoint[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object") continue;
    const checkpoint = row as Checkpoint;
    if (typeof checkpoint.id !== "string" || typeof checkpoint.label !== "string") continue;
    if (typeof checkpoint.createdAt !== "number" || !Number.isFinite(checkpoint.createdAt))
      continue;
    if (!checkpoint.before || typeof checkpoint.before !== "object") continue;
    const before: Record<string, string | null> = {};
    for (const [rawPath, content] of Object.entries(checkpoint.before)) {
      const path = safeRelPath(rawPath);
      if (!path) continue;
      if (typeof content === "string" || content === null) before[path] = content;
    }
    const left = validLeft(checkpoint.left, before, files);
    const moved = validMoved(checkpoint.moved, before);
    out.push({
      id: checkpoint.id,
      createdAt: checkpoint.createdAt,
      label: checkpoint.label,
      messageId: typeof checkpoint.messageId === "string" ? checkpoint.messageId : null,
      before,
      ...(left ? { left } : {}),
      ...(moved ? { moved } : {}),
    });
  }
  return out.slice(-MAX_CHECKPOINTS);
}
