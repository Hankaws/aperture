import { PROVIDERS, providerShort, type ModelSource, type ProviderId } from "./plans.ts";

/** What of an account the names of its models need. `AccountSnapshot` has all of this. */
export type CaptionAccount = {
  modelSource: ModelSource;
  keys: Record<ProviderId, { set: boolean; last4: string | null }>;
  custom: { base: string | null; model: string | null; keySet: boolean; last4: string | null };
};

/** Said wherever Composer names its model and nobody's key answers yet. */
export const NO_MODEL_KEY = "No model key yet";
export const RECORDED_DEMO = "Recorded demo";

const LOCAL_UNSET = "This computer (set up)";

/** For a choice of Grok without its key: whether there is another model to pick, or none at all. */
function nothingPicked({ keys, custom }: CaptionAccount): string {
  const other = PROVIDERS.some(({ id }) => keys[id].set) || Boolean(custom.base && custom.model);
  return other ? "No model picked" : NO_MODEL_KEY;
}

/**
 * The model that Composer uses, by name. It never names a key that the account does not have: a new
 * account's choice is Grok, before it has any key. `local` is the model set up in this browser.
 */
export function modelCaption(account: CaptionAccount | null, local: string | null): string {
  if (!account) return NO_MODEL_KEY;
  const { modelSource: source, custom } = account;
  if (source === "local") return local ? `This computer · ${local}` : LOCAL_UNSET;
  if (source === "custom") {
    const name = `Custom · ${custom.model ?? "endpoint"}`;
    return custom.keySet && custom.last4 ? `${name} ···${custom.last4}` : name;
  }
  const provider = source === "hosted" ? "grok" : source;
  const key = account.keys[provider];
  if (!key.set)
    return source === "hosted" ? nothingPicked(account) : `No ${providerShort(provider)} key`;
  return `Your ${providerShort(provider)} ${key.last4 ? `···${key.last4}` : "key"}`;
}

export type ModelOption = { value: ModelSource; label: string; disabled: boolean };

/**
 * The models to pick from beside Composer's box: the ones the account can use by name, the others as
 * what they need. Grok is there once, though "hosted" and "grok" both mean its key.
 */
export function modelOptions(
  account: CaptionAccount,
  /** The model picked now. */
  source: ModelSource | null,
  { local, recorded }: { local: string | null; recorded: boolean },
): ModelOption[] {
  const options: ModelOption[] = [];
  // Picked for a new account by default: what it stands for, not a key nobody saved.
  if (source === "hosted" && !account.keys.grok.set)
    options.push({
      value: "hosted",
      label: recorded ? RECORDED_DEMO : nothingPicked(account),
      disabled: false,
    });
  for (const { id, short } of PROVIDERS) {
    const { set } = account.keys[id];
    options.push({
      value: id === "grok" && set && source !== "grok" ? "hosted" : id,
      label: set ? `Your ${short}` : `${short} (add key)`,
      disabled: !set,
    });
  }
  const { base, model } = account.custom;
  options.push(
    {
      value: "custom",
      label: model ? `Custom · ${model}` : "Custom (set endpoint)",
      disabled: !base || !model,
    },
    { value: "local", label: local ? `This computer · ${local}` : LOCAL_UNSET, disabled: !local },
  );
  return options;
}
