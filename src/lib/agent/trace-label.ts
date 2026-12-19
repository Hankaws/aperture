import type { ToolTrace } from "@/lib/workspace/types";

type Args = ToolTrace["args"];

/**
 * How an agent step reads in the trace: a plain sentence ("Read src/store.ts")
 * in place of the tool's name and its arguments, and a duration only when it
 * was long enough to notice. Every tool in `AGENT_TOOLS` has a sentence here;
 * a test fails when a new one does not.
 */
export class TraceLabel {
  /** The names an ACP agent's steps are shown under (`acpTraceName`) for the tools they stand for. */
  private static readonly ACP_NAMES: Readonly<Record<string, string>> = {
    read: "read_file",
    grep: "grep",
    search: "semantic_search",
    ls: "list_dir",
    edit: "propose_edit",
    plan: "set_plan",
  };

  private static readonly SENTENCES: Readonly<Record<string, (args: Args) => string>> = {
    set_plan: (a) => {
      const count = TraceLabel.listLength(a.entries);
      return count
        ? `Updated the plan (${count} ${count === 1 ? "step" : "steps"})`
        : "Updated the plan";
    },
    semantic_search: (a) => `Searched the project for ${TraceLabel.quote(a.query)}`,
    grep: (a) => `Searched files for ${TraceLabel.quote(a.pattern)}${TraceLabel.within(a.path)}`,
    read_file: (a) =>
      `Read ${TraceLabel.text(a.path, "a file")}${TraceLabel.lines(a.startLine, a.endLine)}`,
    list_dir: (a) =>
      TraceLabel.text(a.prefix)
        ? `Listed ${TraceLabel.text(a.prefix)}`
        : "Listed the project's files",
    find_references: (a) => `Found where ${TraceLabel.text(a.name, "a name")} is used`,
    find_symbol: (a) => `Found where ${TraceLabel.quote(a.query)} is defined`,
    rename_symbol: (a) =>
      `Renamed ${TraceLabel.text(a.name, "a name")} to ${TraceLabel.text(a.newName, "a new name")}`,
    move_file: (a) =>
      `Moved ${TraceLabel.text(a.from, "a file")} to ${TraceLabel.text(a.to, "a new path")}`,
    delete_file: (a) => `Removed ${TraceLabel.text(a.path, "a file")}`,
    propose_edit: (a) => `Proposed an edit to ${TraceLabel.text(a.path, "a file")}`,
    run_script: (a) => `Ran ${TraceLabel.text(a.script, "a script")}`,
    mcp_call: (a) =>
      `Called ${TraceLabel.text(a.tool, "a tool")} on ${TraceLabel.text(a.server, "a connected server")}`,
    load_skill: (a) => `Loaded the ${TraceLabel.text(a.name, "named")} skill`,
    ask_user: () => "Asked you a question",
    web_fetch: (a) => `Read ${TraceLabel.text(a.url, "a web page")}`,
    read_output: (a) =>
      `Read back a long output${a.grep ? ` for ${TraceLabel.quote(a.grep)}` : ""}`,
    note_diff: (a) =>
      `Noted a ${a.bug ? "bug" : "comment"} in ${TraceLabel.text(a.path, "the diff")}`,
  };

  /** The step as one sentence. A name that is not a known tool keeps its own name, with the path or query it was given. */
  static sentence(trace: Pick<ToolTrace, "name" | "args">): string {
    // A review of several files names the file first: "src/a.ts · read_file".
    const parts = trace.name.split(" · ");
    const tool = parts.pop() ?? trace.name;
    const prefix = parts.length ? `${parts.join(" · ")} · ` : "";
    const known = TraceLabel.SENTENCES[TraceLabel.toolName(tool)];
    if (known) return prefix + known(trace.args);
    const detail = TraceLabel.text(trace.args.path) || TraceLabel.text(trace.args.query);
    return prefix + tool.replace(/_/g, " ") + (detail ? ` · ${detail}` : "");
  }

  /** The tool a step ran, whichever name it is shown under; a name that is not one of ours comes back as it was. */
  private static toolName(shown: string): string {
    if (TraceLabel.SENTENCES[shown]) return shown;
    const alias = TraceLabel.ACP_NAMES[shown.toLowerCase()];
    return alias && TraceLabel.SENTENCES[alias] ? alias : shown;
  }

  /** The tools that have a sentence. */
  static get toolNames(): string[] {
    return Object.keys(TraceLabel.SENTENCES);
  }

  /** How long the step took, or `null` under a second, which is not worth a number. */
  static duration(ms: number): string | null {
    if (!(ms >= 1000)) return null;
    if (ms < 10_000) return `${(Math.floor(ms / 100) / 10).toFixed(1)}s`;
    const seconds = Math.floor(ms / 1000);
    return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  }

  private static text(value: unknown, fallback = ""): string {
    return typeof value === "string" && value.trim() ? value.trim() : fallback;
  }

  private static quote(value: unknown): string {
    const text = TraceLabel.text(value);
    return text ? `“${text.length > 60 ? `${text.slice(0, 59)}…` : text}”` : "something";
  }

  private static within(path: unknown): string {
    const text = TraceLabel.text(path);
    return text ? ` in ${text}` : "";
  }

  private static lines(start: unknown, end: unknown): string {
    if (typeof start !== "number") return "";
    return typeof end === "number" && end !== start
      ? ` (lines ${start}–${end})`
      : ` (line ${start})`;
  }

  /** `toPlainArgs` keeps an array as its JSON text. */
  private static listLength(value: unknown): number {
    if (typeof value !== "string") return 0;
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.length : 0;
    } catch {
      return 0;
    }
  }
}
