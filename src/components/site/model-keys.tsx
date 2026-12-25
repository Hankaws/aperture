import { useEffect, useState } from "react";
import { LearnMore } from "@/components/ui/learn-more";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  saveProviderKey,
  saveCustomEndpoint,
  setModelSource,
  type AccountSnapshot,
} from "@/lib/billing/api";
import { listCustomModels } from "@/lib/billing/list-models.api";
import { testModel } from "@/lib/billing/model-test.api";
import { testView, type ModelTest } from "@/lib/billing/model-test";
import {
  CUSTOM_PRESETS,
  endpointHost,
  endpointNeedsKey,
  sameEndpoint,
} from "@/lib/agent/custom-endpoint";
import { modelListKind, type ListedModel, type ModelListKind } from "@/lib/agent/free-models";
import { hasOwnModel, usesKeyOf } from "@/lib/agent/own-model";
import {
  LOCAL_DEFAULT_BASE,
  cleanLocalModel,
  listLocalModels,
  localFailure,
  normalizeLocalBase,
  readLocalModel,
  saveLocalModel,
} from "@/lib/agent/local-model";
import { PROVIDERS, planById, type ProviderId } from "@/lib/billing/plans";
import { modelCaption } from "@/lib/billing/use-account";
import { cn } from "@/lib/utils";

const SECRETS_NOTE: Record<AccountSnapshot["secrets"], string> = {
  "secrets-key":
    "Protected by this deployment’s secrets key, so changing its sign-in secret will not erase them.",
  moving: "Moving to this deployment’s secrets key. This finishes on its own.",
  "sign-in-secret":
    "Protected by this deployment’s sign-in secret: if that changes, keys have to be added again. Its owner can set APERTURE_SECRETS_KEY to prevent that.",
};

export function ModelKeys({
  account,
  onAccount,
}: {
  account: AccountSnapshot;
  onAccount: (next: AccountSnapshot) => void;
}) {
  const [tab, setTab] = useState<ProviderId | "custom" | "local">(
    account.modelSource === "custom" || account.modelSource === "local"
      ? account.modelSource
      : account.preferredProvider,
  );
  const plan = planById(account.plan);
  const slotsLeft = Math.max(0, account.byokSlots - account.keyCount);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-xl font-medium tracking-tight">API keys</h2>
          <p className="mt-1 max-w-xl text-sm text-pretty text-muted">
            Attach the keys you already pay for: {plan.name} allows {plan.byokSlots}{" "}
            {plan.byokSlots === 1 ? "provider" : "providers"}. They are encrypted and never shown
            again.
          </p>
          <LearnMore className="max-w-xl">
            <p>
              A custom endpoint does not use a slot. Keys are encrypted at rest, and only their last
              four characters are ever sent back to the browser.{" "}
              <Link
                to="/privacy"
                className="text-fg underline decoration-subtle underline-offset-2 hover:decoration-fg"
              >
                What that key’s provider can see.
              </Link>
            </p>
            <p>{SECRETS_NOTE[account.secrets]}</p>
          </LearnMore>
        </div>
        <p className="text-sm tabular-nums text-subtle">
          {account.keyCount} / {account.byokSlots} keys
        </p>
      </div>

      <ModelInUse account={account} />

      <div className="flex flex-wrap rounded-lg border border-border p-1">
        {PROVIDERS.map((provider) => (
          <button
            key={provider.id}
            type="button"
            onClick={() => setTab(provider.id)}
            className={cn(
              "h-11 min-w-[5.5rem] flex-1 rounded-md px-2 text-sm",
              tab === provider.id ? "bg-elevated text-fg" : "text-muted hover:text-fg",
            )}
          >
            {provider.short}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setTab("custom")}
          className={cn(
            "h-11 min-w-[5.5rem] flex-1 rounded-md px-2 text-sm",
            tab === "custom" ? "bg-elevated text-fg" : "text-muted hover:text-fg",
          )}
        >
          Custom
        </button>
        <button
          type="button"
          onClick={() => setTab("local")}
          className={cn(
            "h-11 min-w-[5.5rem] flex-1 rounded-md px-2 text-sm",
            tab === "local" ? "bg-elevated text-fg" : "text-muted hover:text-fg",
          )}
        >
          This computer
        </button>
      </div>

      {tab === "local" ? (
        <LocalPanel account={account} onAccount={onAccount} />
      ) : tab === "custom" ? (
        <CustomPanel account={account} onAccount={onAccount} />
      ) : (
        PROVIDERS.map((provider) =>
          tab === provider.id ? (
            <ProviderPanel
              key={provider.id}
              provider={provider.id}
              label={provider.label}
              hint={provider.hint}
              placeholder={provider.placeholder}
              keysPage={provider.keysPage}
              account={account}
              slotsLeft={slotsLeft}
              onAccount={onAccount}
            />
          ) : null,
        )
      )}
    </div>
  );
}

/** The one model Composer uses now, or what is missing for one. */
function ModelInUse({ account }: { account: AccountSnapshot }) {
  const { modelSource } = account;
  const ready =
    modelSource === "local" ? readLocalModel() !== null : hasOwnModel(account, modelSource);
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-border bg-surface p-5">
      <div>
        <p className="text-sm font-medium">{modelCaption(account)}</p>
        <p className="mt-1 text-sm text-pretty text-subtle">
          {!ready
            ? "Save a key below, and Composer uses it. If you have one there already, press Use in Composer."
            : modelSource === "local"
              ? "Runs on this computer. Nobody bills you for it."
              : "Its provider bills you for what Composer uses."}
        </p>
      </div>
      {ready && (
        <span className="rounded-full border border-ok/30 bg-ok/10 px-2 py-0.5 text-xs text-ok">
          In use
        </span>
      )}
    </div>
  );
}

function ProviderPanel({
  provider,
  label,
  hint,
  placeholder,
  keysPage,
  account,
  slotsLeft,
  onAccount,
}: {
  provider: ProviderId;
  label: string;
  hint: string;
  placeholder: string;
  keysPage: string;
  account: AccountSnapshot;
  slotsLeft: number;
  onAccount: (next: AccountSnapshot) => void;
}) {
  const status = account.keys[provider];
  const locked = !status.set && slotsLeft <= 0;
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [pulse, setPulse] = useState(0);
  const preferred = usesKeyOf(account.modelSource, provider);

  async function save() {
    const key = value.trim();
    if (!key) return;
    setBusy(true);
    try {
      const next = await saveProviderKey({ data: { provider, key } });
      onAccount(next);
      setValue("");
      setPulse((n) => n + 1);
      toast.success(`${label} key saved`, {
        description: usesKeyOf(next.modelSource, provider)
          ? "Composer uses it from your next message."
          : "Composer keeps the model you have. Press Use in Composer to change to this one.",
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save key");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      const next = await saveProviderKey({ data: { provider, key: "" } });
      onAccount(next);
      toast.success(`${label} key removed`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not remove key");
    } finally {
      setBusy(false);
    }
  }

  async function prefer() {
    try {
      const next = await setModelSource({ data: provider });
      onAccount(next);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update preferred model");
    }
  }

  return (
    <div className="rounded-2xl border border-border bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium">{label}</p>
          <p className="mt-1 text-sm text-subtle">{hint}</p>
        </div>
        {status.set ? (
          <span
            key={pulse}
            className={`rounded-full border border-ok/30 bg-ok/10 px-2 py-0.5 text-xs text-ok ${pulse > 0 ? "connected-pulse" : ""}`}
          >
            Linked · {status.last4}
          </span>
        ) : (
          <span className="rounded-full border border-border px-2 py-0.5 text-xs text-subtle">
            Not linked
          </span>
        )}
      </div>

      {locked ? (
        <p className="mt-4 text-sm text-muted">
          {planById(account.plan).name} allows {account.byokSlots}{" "}
          {account.byokSlots === 1 ? "key" : "keys"}. Remove one to add {label}.
        </p>
      ) : (
        <form
          className="mt-4 flex flex-col gap-2 sm:flex-row"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <Input
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder={status.set ? `Replace key (${placeholder})` : placeholder}
            className="font-mono"
          />
          <Button type="submit" disabled={busy || value.trim().length < 8} className="sm:w-36">
            {busy ? "Saving…" : status.set ? "Replace" : "Save key"}
          </Button>
        </form>
      )}

      {status.set ? (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button
            variant={preferred ? "subtle" : "outline"}
            size="sm"
            disabled={preferred}
            onClick={() => void prefer()}
          >
            {preferred ? "Preferred" : "Use in Composer"}
          </Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void remove()}>
            Remove
          </Button>
          <TestModel source={provider} label={label} />
        </div>
      ) : (
        !locked && (
          <p className="mt-3 text-xs leading-relaxed text-subtle">
            No key yet? Make one at{" "}
            <a
              href={keysPage}
              className="text-muted underline underline-offset-2 hover:text-fg"
              target="_blank"
              rel="noreferrer"
            >
              {new URL(keysPage).host}
            </a>
            , then paste it here.
          </p>
        )
      )}
      <p className="mt-3 text-xs leading-relaxed text-subtle">
        Encrypted at rest. Composer uses the model you pick — never Auto, never a silent fallback. A
        project can have a second one, which you choose under Agents.
      </p>
    </div>
  );
}

/**
 * Tests a saved key, or the custom endpoint, with one tiny request: "Works",
 * or what is wrong and what to do, right under it. Spends a few tokens of
 * the person's own key.
 */
function TestModel({ source, label }: { source: ProviderId | "custom"; label: string }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ModelTest | null>(null);

  async function run() {
    setBusy(true);
    setResult(null);
    try {
      setResult(await testModel({ data: { source } }));
    } catch (error) {
      setResult({
        ok: false,
        error: error instanceof Error ? error.message : "The test could not run.",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={busy}
        onClick={() => void run()}
        aria-label={`Test ${label}`}
        title="Send one tiny request with this key"
      >
        {busy ? "Testing…" : "Test"}
      </Button>
      {result && <TestResult result={result} />}
    </>
  );
}

/** The result on its own row: what happened, then what to change. */
function TestResult({ result }: { result: ModelTest }) {
  const view = testView(result);
  return (
    <p
      role="status"
      className={cn(
        "basis-full rounded-lg border px-3 py-2 text-xs text-pretty [overflow-wrap:anywhere]",
        view.tone === "ok" && "border-ok/30 bg-ok/10 text-ok",
        view.tone === "warn" && "border-border bg-elevated text-fg",
        view.tone === "bad" && "border-danger/40 bg-danger/10 text-danger",
      )}
    >
      <span className="font-medium">{view.lead}</span>
      {view.rest && (
        <span className={cn("mt-1 block", view.tone === "bad" ? "text-danger/90" : "text-muted")}>
          {view.rest}
        </span>
      )}
    </p>
  );
}

function CustomPanel({
  account,
  onAccount,
}: {
  account: AccountSnapshot;
  onAccount: (next: AccountSnapshot) => void;
}) {
  const saved = account.custom;
  const [base, setBase] = useState(saved?.base ?? CUSTOM_PRESETS[0].base);
  const [model, setModel] = useState(saved?.model ?? CUSTOM_PRESETS[0].model);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [listing, setListing] = useState(false);
  const [models, setModels] = useState<ListedModel[] | null>(null);
  const [listKind, setListKind] = useState<ModelListKind | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const selected = account.modelSource === "custom";
  const kind = modelListKind(base);
  const needsKey = endpointNeedsKey(base);
  /** The saved key goes only to the server it was saved for. */
  const keepsKey = saved?.keySet === true && sameEndpoint(saved.base, base);
  const keyMissing = needsKey && !key.trim() && !keepsKey;

  function applyPreset(id: (typeof CUSTOM_PRESETS)[number]["id"]) {
    const preset = CUSTOM_PRESETS.find((item) => item.id === id);
    if (!preset) return;
    setBase(preset.base);
    setModel(preset.model);
    setKey("");
    setModels(null);
    setListKind(null);
    setListError(null);
  }

  async function showModels() {
    setListing(true);
    setListError(null);
    try {
      const out = await listCustomModels({
        data: { base: base.trim(), key: key.trim() || undefined },
      });
      if (!out.ok) {
        setModels(null);
        setListError(out.error);
        return;
      }
      setListKind(out.kind);
      setModels(out.models);
      if (out.models.length === 0) {
        setListError(
          out.kind === "free"
            ? "OpenRouter lists no free models right now."
            : "That server lists no models.",
        );
      } else if (!out.models.some((item) => item.id === model.trim())) {
        setModel(out.models[0]!.id);
      }
    } catch (error) {
      setModels(null);
      setListError(error instanceof Error ? error.message : "Could not list models.");
    } finally {
      setListing(false);
    }
  }

  async function save(clearKey = false) {
    if (!clearKey && endpointNeedsKey(base) && !key.trim() && !keepsKey) {
      toast.error(
        kind === "free"
          ? "OpenRouter still needs a key for a free model. Paste it above, then save."
          : "This host needs an API key. Paste it above, then save.",
      );
      return;
    }
    setBusy(true);
    try {
      const next = await saveCustomEndpoint({
        data: { base: base.trim(), model: model.trim(), key: key.trim(), clearKey },
      });
      onAccount(next);
      setKey("");
      toast.success(clearKey ? "Custom key removed" : "Custom endpoint saved");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save endpoint");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl border border-border bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium">Custom endpoint</p>
          <p className="mt-1 max-w-xl text-sm text-pretty text-subtle">
            Any OpenAI-compatible <span className="font-mono">/v1</span> base. Ollama and LM Studio
            are reached from this server, so they have to be on the same machine. OpenRouter and
            other hosts need https. A custom endpoint does not use a key slot.
          </p>
        </div>
        {selected && saved?.base ? (
          <span className="rounded-full border border-ok/30 bg-ok/10 px-2 py-0.5 text-xs text-ok">
            Selected
          </span>
        ) : saved?.keySet ? (
          <span className="rounded-full border border-ok/30 bg-ok/10 px-2 py-0.5 text-xs text-ok">
            Key · {saved.last4}
          </span>
        ) : (
          <span className="rounded-full border border-border px-2 py-0.5 text-xs text-subtle">
            No key
          </span>
        )}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {CUSTOM_PRESETS.map((preset) => (
          <Button
            key={preset.id}
            type="button"
            variant="outline"
            size="sm"
            onClick={() => applyPreset(preset.id)}
          >
            {preset.label}
          </Button>
        ))}
      </div>

      <form
        className="mt-4 space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          void save(false);
        }}
      >
        <label className="block text-xs text-subtle">
          Base URL
          <Input
            value={base}
            onChange={(event) => {
              setBase(event.target.value);
              setModels(null);
              setListError(null);
            }}
            spellCheck={false}
            autoComplete="off"
            placeholder="http://127.0.0.1:11434/v1"
            className="mt-1 font-mono"
          />
        </label>
        {models && models.length > 0 && (
          <label className="block text-xs text-subtle">
            {listKind === "free" ? "Free models" : "Models"}
            <select
              value={models.some((item) => item.id === model) ? model : ""}
              onChange={(event) => setModel(event.target.value)}
              aria-label={listKind === "free" ? "Free models" : "Models"}
              className="mt-1 h-11 w-full rounded-md border border-border bg-bg px-2 text-sm text-fg"
            >
              {models.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="block text-xs text-subtle">
          Model
          <Input
            value={model}
            onChange={(event) => setModel(event.target.value)}
            spellCheck={false}
            autoComplete="off"
            placeholder={kind === "free" ? "openrouter/free" : "llama3.1"}
            className="mt-1 font-mono"
          />
        </label>
        {models && models.length > 0 && (
          <p className="text-xs text-subtle">
            {listKind === "free"
              ? "Free on OpenRouter. The field still takes any model id."
              : listKind === "local"
                ? "What this server has installed."
                : "What this endpoint lists. Only OpenRouter says which of them are free."}
          </p>
        )}
        {listError && <p className="text-sm text-danger">{listError}</p>}
        <label className="block text-xs text-subtle">
          API key
          <Input
            type="password"
            value={key}
            onChange={(event) => setKey(event.target.value)}
            spellCheck={false}
            autoComplete="off"
            placeholder={
              keepsKey
                ? `Leave blank to keep ····${saved.last4 ?? ""}`
                : needsKey
                  ? kind === "free"
                    ? "Required — a free model still needs a key"
                    : "Required for this host"
                  : "Optional — leave blank for Ollama"
            }
            className="mt-1 font-mono"
          />
        </label>
        <p className="text-xs leading-relaxed text-subtle">
          {needsKey ? (
            kind === "free" ? (
              <>
                A free model still needs a key. Get a free one at{" "}
                <a
                  href="https://openrouter.ai/keys"
                  className="text-muted underline underline-offset-2 hover:text-fg"
                  target="_blank"
                  rel="noreferrer"
                >
                  openrouter.ai/keys
                </a>
                , paste it here, then save.
              </>
            ) : (
              "This host needs an API key. Only Ollama and LM Studio on this machine can be left blank."
            )
          ) : (
            "No key is needed for Ollama or LM Studio on this machine."
          )}
        </p>
        {keyMissing && (
          <p className="text-xs text-danger">
            Paste an API key before saving. The test cannot run without one.
          </p>
        )}
        {saved?.keySet && !keepsKey && (
          <p className="text-xs text-pretty text-subtle">
            The saved key ····{saved.last4 ?? ""} is for{" "}
            {endpointHost(saved.base) ?? "the old address"}. Saving another address removes it.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            type="submit"
            disabled={busy || listing || !base.trim() || !model.trim()}
            className="sm:w-40"
          >
            {busy ? "Saving…" : "Save endpoint"}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={listing || busy || !kind}
            onClick={() => void showModels()}
          >
            {listing ? "Listing…" : kind === "free" ? "Show free models" : "Show models"}
          </Button>
          {saved?.keySet && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => void save(true)}
            >
              Remove key
            </Button>
          )}
          {saved?.base && saved.model ? <TestModel source="custom" label="the endpoint" /> : null}
          {selected ? (
            <span className="text-xs text-subtle">Composer is using this endpoint.</span>
          ) : null}
        </div>
      </form>
      <p className="mt-3 text-xs leading-relaxed text-subtle">
        Saving selects it in Composer. http is only allowed for 127.0.0.1, localhost, and ::1. The
        key, if you set one, is encrypted and is not sent back here.
      </p>
    </div>
  );
}

const LOCAL_PRESETS = [
  { label: "Ollama", base: LOCAL_DEFAULT_BASE },
  { label: "LM Studio", base: "http://127.0.0.1:1234/v1" },
] as const;

/**
 * A model on this computer, run from this browser tab: the address and model
 * stay in this browser, and a turn goes from the page straight to the model,
 * not through Aperture's server. So it works on the hosted site too.
 */
function LocalPanel({
  account,
  onAccount,
}: {
  account: AccountSnapshot;
  onAccount: (next: AccountSnapshot) => void;
}) {
  const [saved, setSaved] = useState(() => readLocalModel());
  const [base, setBase] = useState(saved?.base ?? LOCAL_DEFAULT_BASE);
  const [model, setModel] = useState(saved?.model ?? "");
  const [models, setModels] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"connect" | "save" | null>(null);
  // Known only in the browser; the page renders on the server first.
  const [origin, setOrigin] = useState("https://your-aperture-address");
  useEffect(() => setOrigin(window.location.origin), []);
  const selected = account.modelSource === "local" && saved !== null;
  const cleanBase = normalizeLocalBase(base);

  async function connect() {
    if (!cleanBase) return;
    setBusy("connect");
    setError(null);
    try {
      const found = await listLocalModels(cleanBase);
      setModels(found);
      if (found.length > 0 && !found.includes(model)) setModel(found[0]!);
      if (found.length === 0)
        setError(
          "Connected, but the server lists no models. Pull one first, for example: ollama pull qwen2.5-coder:7b",
        );
    } catch (failure) {
      setModels(null);
      setError(localFailure(cleanBase, origin, failure));
    } finally {
      setBusy(null);
    }
  }

  async function saveAndUse() {
    const name = cleanLocalModel(model);
    if (!cleanBase || !name) return;
    setBusy("save");
    try {
      const next = { base: cleanBase, model: name };
      saveLocalModel(next);
      setSaved(next);
      onAccount(await setModelSource({ data: "local" }));
      toast.success(`Composer uses ${name} on this computer`);
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "Could not switch");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="rounded-2xl border border-border bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium">A model on this computer</p>
          <p className="mt-1 max-w-xl text-sm text-pretty text-subtle">
            Ollama or LM Studio, called from this browser tab. A turn goes from this page straight
            to your machine, not through Aperture&apos;s server, so it works on the hosted site and
            costs nothing. The address is kept in this browser only.
          </p>
        </div>
        {selected ? (
          <span className="rounded-full border border-ok/30 bg-ok/10 px-2 py-0.5 text-xs text-ok">
            Selected
          </span>
        ) : null}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {LOCAL_PRESETS.map((preset) => (
          <Button
            key={preset.label}
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setBase(preset.base);
              setModels(null);
              setError(null);
            }}
          >
            {preset.label}
          </Button>
        ))}
      </div>

      <form
        className="mt-4 space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          void saveAndUse();
        }}
      >
        <label className="block text-xs text-subtle">
          Address
          <div className="mt-1 flex gap-2">
            <Input
              value={base}
              onChange={(event) => {
                setBase(event.target.value);
                setModels(null);
                setError(null);
              }}
              spellCheck={false}
              autoComplete="off"
              placeholder={LOCAL_DEFAULT_BASE}
              className="font-mono"
              aria-invalid={!cleanBase}
            />
            <Button
              type="button"
              variant="outline"
              disabled={!cleanBase || busy !== null}
              onClick={() => void connect()}
            >
              {busy === "connect" ? "Connecting…" : "Connect"}
            </Button>
          </div>
        </label>
        {!cleanBase && (
          <p className="text-xs text-danger">
            Use an address on this computer: localhost, 127.0.0.1 or ::1.
          </p>
        )}
        <label className="block text-xs text-subtle">
          Model
          {models && models.length > 0 ? (
            <select
              value={model}
              onChange={(event) => setModel(event.target.value)}
              className="mt-1 h-9 w-full rounded-md border border-border bg-bg px-2 font-mono text-sm text-fg"
            >
              {models.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          ) : (
            <Input
              value={model}
              onChange={(event) => setModel(event.target.value)}
              spellCheck={false}
              autoComplete="off"
              placeholder="qwen2.5-coder:7b"
              className="mt-1 font-mono"
            />
          )}
        </label>
        {error && <p className="text-sm text-danger">{error}</p>}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            type="submit"
            disabled={busy !== null || !cleanBase || !cleanLocalModel(model)}
            className="sm:w-40"
          >
            {busy === "save" ? "Saving…" : selected ? "Save" : "Save and use"}
          </Button>
          {selected ? (
            <span className="text-xs text-subtle">Composer is using this model.</span>
          ) : null}
        </div>
      </form>

      <div className="mt-4 space-y-1.5 text-xs leading-relaxed text-subtle">
        <p className="text-muted">Let this page reach your model:</p>
        <p>
          Ollama in a terminal:{" "}
          <code className="font-mono text-fg">OLLAMA_ORIGINS={origin} ollama serve</code>
        </p>
        <p>
          Ollama app on a Mac:{" "}
          <code className="font-mono text-fg">
            launchctl setenv OLLAMA_ORIGINS &quot;{origin}&quot;
          </code>
          , then quit and reopen Ollama.
        </p>
        <p>LM Studio: turn on CORS in the Developer tab&apos;s server settings.</p>
        <p>
          If the browser asks to let this site reach devices on your network, allow it. Pick a model
          that can call tools, such as qwen2.5-coder or llama3.1: Composer reads and edits files
          through tools.
        </p>
      </div>
    </div>
  );
}
