import { useEffect, useSyncExternalStore } from "react";
import { readLocalModel } from "@/lib/agent/local-model";
import { noteAnswers } from "@/lib/ui-store";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { createAccountReader } from "./account-reader";
import { getAccount, type AccountSnapshot } from "./api";
import { providerShort } from "./plans";

// Filled only from effects and clicks, so never on the server, where it would be shared by everyone.
// Every read or change goes through here, so the editor's label for what answers follows a new key
// or a switched model at once.
const reader = createAccountReader<AccountSnapshot>({
  read: () => getAccount(),
  note: (account) => noteAnswers({ aiAccount: account }),
});
const atFirst = reader.state();

export function useAccount() {
  const { user, isPending } = useCurrentUserState();
  const userId = user?.id ?? null;
  const state = useSyncExternalStore(reader.subscribe, reader.state, () => atFirst);

  useEffect(() => {
    if (!isPending) reader.open(userId);
  }, [isPending, userId]);

  useEffect(() => {
    window.addEventListener("online", reader.online);
    return () => window.removeEventListener("online", reader.online);
  }, []);

  return {
    // Never someone else's, not even for the moment before the effect above has run.
    account: state.userId === userId ? state.account : null,
    failed: state.userId === userId ? state.failed : null,
    setAccount: reader.set,
    loading: state.loading,
    user,
    isPending,
    refresh: reader.refresh,
  };
}

export function modelCaption(account: AccountSnapshot | null): string {
  if (!account) return "Your Grok key";
  if (account.modelSource === "hosted") {
    const last4 = account.keys.grok?.last4;
    return last4 ? `Your Grok ···${last4}` : "Your Grok key";
  }
  if (account.modelSource === "local") {
    const local = readLocalModel();
    return local ? `This computer · ${local.model}` : "This computer (set up)";
  }
  if (account.modelSource === "custom") {
    const model = account.custom?.model ?? "endpoint";
    return account.custom?.keySet && account.custom.last4
      ? `Custom · ${model} ···${account.custom.last4}`
      : `Custom · ${model}`;
  }
  const name = providerShort(account.modelSource);
  const last4 = account.keys[account.modelSource]?.last4;
  return last4 ? `Your ${name} ···${last4}` : `Your ${name}`;
}
