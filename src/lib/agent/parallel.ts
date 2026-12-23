import { isRecord } from "../guards.ts";

export function isReadTool(name: string): boolean {
  return (
    name === "semantic_search" ||
    name === "grep" ||
    name === "read_file" ||
    name === "list_dir" ||
    name === "read_output"
  );
}

export type ParsedCall = {
  id: string;
  name: string;
  args: Record<string, unknown>;
  /** Its arguments did not arrive whole, so it must not run. */
  torn?: boolean;
};

/** A call's arguments, or null when they are not a whole JSON object. */
export function callArgs(json: string): Record<string, unknown> | null {
  try {
    const args: unknown = JSON.parse(json || "{}");
    return isRecord(args) ? args : null;
  } catch {
    return null;
  }
}

export function parseCall(call: {
  id: string;
  function: { name: string; arguments: string };
}): ParsedCall {
  const args = callArgs(call.function.arguments);
  return { id: call.id, name: call.function.name, args: args ?? {}, ...(!args && { torn: true }) };
}

/** What the model is told of a torn call. */
export const TORN_CALL =
  "This call did not run: its arguments did not arrive whole. If they were long, the reply limit cut them off. Send it again with less in it, such as a smaller edit.";

/** Consecutive read-only tools share a batch; mutating tools stay ordered. */
export function partitionCalls(calls: ParsedCall[]): ParsedCall[][] {
  const batches: ParsedCall[][] = [];
  for (const call of calls) {
    const last = batches[batches.length - 1];
    if (last && last.every((c) => isReadTool(c.name)) && isReadTool(call.name)) {
      last.push(call);
      continue;
    }
    batches.push([call]);
  }
  return batches;
}
