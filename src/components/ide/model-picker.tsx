import { useNavigate } from "@tanstack/react-router";
import { setModelSource, type AccountSnapshot } from "@/lib/billing/api";
import { modelOptions } from "@/lib/billing/model-caption";
import type { ModelSource } from "@/lib/billing/plans";
import type { AgentConnection } from "@/lib/acp/api";
import { BUILTIN_ACP } from "@/lib/acp/kinds";
import { readLocalModel } from "@/lib/agent/local-model";
import { cn } from "@/lib/utils";

/** No model: opens the place where a key is saved. */
const ADD_KEY = "add-key";

export type RunTarget =
  | { kind: "model"; source: ModelSource }
  | { kind: "acp"; id: string; name: string; remote: boolean };

export function ModelPicker({
  account,
  target,
  onTarget,
  onAccount,
  agents,
  recorded,
}: {
  account: AccountSnapshot;
  target: RunTarget;
  onTarget: (next: RunTarget) => void;
  onAccount: (next: AccountSnapshot) => void;
  agents: AgentConnection[];
  /** The model picked now is answered from recorded runs. */
  recorded: boolean;
}) {
  const navigate = useNavigate();
  // Kept in this browser, so read here rather than from the account.
  const local = readLocalModel()?.model ?? null;
  const options = modelOptions(account, target.kind === "model" ? target.source : null, {
    local,
    recorded,
  });

  async function pickModel(source: ModelSource) {
    onTarget({ kind: "model", source });
    try {
      onAccount(await setModelSource({ data: source }));
    } catch {
      // keep local pick
    }
  }

  return (
    // Asks for 3.75rem and grows to its text, so the row wraps before the name is squeezed to nothing.
    <label className="relative max-w-max min-w-0 shrink grow basis-15">
      <span className="sr-only">Model</span>
      <select
        className={cn(
          // w-full: on a narrow phone the label shrinks and the select with it, instead of sliding under the send button.
          "h-7 pointer-coarse:h-11 w-full max-w-[12.5rem] truncate rounded-md border border-border bg-bg px-1.5 text-xs text-fg",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50",
        )}
        value={target.kind === "acp" ? `acp:${target.id}` : target.source}
        onChange={(e) => {
          const value = e.target.value;
          if (value === ADD_KEY) {
            void navigate({ to: "/settings", search: { tab: "models" } });
            return;
          }
          if (value.startsWith("acp:")) {
            const id = value.slice(4);
            const builtin = BUILTIN_ACP.find((a) => a.id === id);
            if (builtin) {
              onTarget({ kind: "acp", id: builtin.id, name: builtin.name, remote: false });
              return;
            }
            const agent = agents.find((a) => a.id === id);
            if (agent) onTarget({ kind: "acp", id: agent.id, name: agent.name, remote: true });
            return;
          }
          void pickModel(value as ModelSource);
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
        <option value={ADD_KEY}>Add a model key…</option>
        <optgroup label={account.acp ? "ACP · same diff UI" : "ACP (not on this plan)"}>
          {BUILTIN_ACP.map((agent) => (
            <option key={agent.id} value={`acp:${agent.id}`} disabled={!account.acp}>
              {agent.name}
            </option>
          ))}
          {agents.map((agent) => (
            <option key={agent.id} value={`acp:${agent.id}`}>
              {agent.name} · bridge
            </option>
          ))}
        </optgroup>
      </select>
    </label>
  );
}
