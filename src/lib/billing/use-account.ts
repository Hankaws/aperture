import { useCallback, useEffect, useState } from "react";
import { readLocalModel } from "@/lib/agent/local-model";
import { noteAnswers } from "@/lib/ui-store";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getAccount, type AccountSnapshot } from "./api";
import * as names from "./model-caption";

function sameAccount(a: AccountSnapshot, b: AccountSnapshot): boolean {
  return (
    a.plan === b.plan &&
    a.hostedUsed === b.hostedUsed &&
    a.hostedTurns === b.hostedTurns &&
    a.remaining === b.remaining &&
    a.modelSource === b.modelSource &&
    a.tab === b.tab &&
    a.tabCap === b.tabCap &&
    a.tabUsed === b.tabUsed &&
    a.tabRemaining === b.tabRemaining &&
    a.acp === b.acp &&
    a.backgroundJobs === b.backgroundJobs &&
    a.session.on === b.session.on &&
    a.session.turns === b.session.turns &&
    a.session.cents === b.session.cents &&
    a.session.capTurns === b.session.capTurns &&
    a.session.capCents === b.session.capCents &&
    a.keys.grok.set === b.keys.grok.set &&
    a.keys.openai.set === b.keys.openai.set &&
    a.keys.anthropic.set === b.keys.anthropic.set &&
    a.keys.gemini.set === b.keys.gemini.set &&
    a.keys.deepseek.set === b.keys.deepseek.set &&
    a.secrets === b.secrets
  );
}

export function useAccount() {
  const { user, isPending } = useCurrentUserState();
  const userId = user?.id ?? null;
  const [account, keepAccount] = useState<AccountSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  // Every read or change of the account goes through here, so the editor's label for what
  // answers follows a new key or a switched model at once.
  const setAccount = useCallback((next: AccountSnapshot | null) => {
    noteAnswers({ aiAccount: next });
    keepAccount(next);
  }, []);

  const refresh = useCallback(async () => {
    if (!userId) {
      setAccount(null);
      return null;
    }
    setLoading(true);
    try {
      const next = await getAccount();
      noteAnswers({ aiAccount: next });
      keepAccount((prev) => (prev && sameAccount(prev, next) ? prev : next));
      setFailed(false);
      return next;
    } catch {
      keepAccount(null);
      setFailed(true);
      return null;
    } finally {
      setLoading(false);
    }
  }, [userId, setAccount]);

  useEffect(() => {
    if (isPending) return;
    void refresh();
  }, [isPending, refresh]);

  /** Whether the account is known. Before the first read has begun, it is on its way too. */
  const read = account ? "read" : failed && !loading ? "failed" : "reading";
  return { account, setAccount, loading, read, user, isPending, refresh } as const;
}

/** `modelCaption` with the model set up in this browser. */
export function modelCaption(account: AccountSnapshot | null): string {
  return names.modelCaption(account, readLocalModel()?.model ?? null);
}
