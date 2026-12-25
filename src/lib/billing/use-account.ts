import { useEffect, useSyncExternalStore } from "react";
import { readLocalModel } from "@/lib/agent/local-model";
import { noteAnswers } from "@/lib/ui-store";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { createAccountReader } from "./account-reader";
import { getAccount, type AccountSnapshot } from "./api";
import * as names from "./model-caption";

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

  // Never someone else's, not even for the moment before the effect above has run.
  const mine = state.userId === userId;
  const account = mine ? state.account : null;
  const failed = mine ? state.failed : null;
  return {
    account,
    failed,
    /** Whether the account is known. Before the first read has begun, it is on its way too. */
    read: account ? "read" : failed && !state.loading ? "failed" : "reading",
    setAccount: reader.set,
    loading: state.loading,
    user,
    isPending,
    refresh: reader.refresh,
  } as const;
}

/** `modelCaption` with the model set up in this browser. */
export function modelCaption(account: AccountSnapshot | null): string {
  return names.modelCaption(account, readLocalModel()?.model ?? null);
}
