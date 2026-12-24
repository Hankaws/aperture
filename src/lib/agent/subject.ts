import { filesAbout, indexFiles } from "../indexer/search.ts";
import { isContextSource, parseMentions } from "../workspace/mentions.ts";
import type { MemoryTask } from "./memory-retrieval.ts";
import type { AgentInput } from "./types.ts";

type Turn = Pick<AgentInput, "instruction" | "approvedPlan" | "history">;

/** What a turn is about, for finding files and notes. "Build it." says nothing: the plan and the messages before it do. */
export function subjectOf({ instruction, approvedPlan = [], history }: Turn): string {
  const asked = history.filter((turn) => turn.role === "user").slice(-2);
  return [instruction, ...[...approvedPlan, ...asked].map(({ content }) => content)].join("\n");
}

/** How many of the files a search finds count as what a turn is about. */
const CLOSEST = 5;

/** A turn, for choosing its project notes: what it is about, and the files such a note may name. */
export function memoryTask(
  input: Turn & Pick<AgentInput, "activePath" | "files">,
): Exclude<MemoryTask, string> {
  const text = subjectOf(input);
  return {
    text,
    files: () => {
      const files = Object.fromEntries(input.files.map(({ path, content }) => [path, content]));
      return [
        ...parseMentions(input.instruction, files).filter((path) => !isContextSource(path)),
        ...(input.activePath ? [input.activePath] : []),
        ...filesAbout(indexFiles(files), text).slice(0, CLOSEST),
      ];
    },
  };
}
