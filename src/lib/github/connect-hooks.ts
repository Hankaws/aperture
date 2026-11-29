import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { githubConnectAvailable } from "./api";
import { outcomeMessage } from "./oauth";

let available: Promise<boolean> | null = null;

/** Whether this site can connect GitHub with GitHub's approval screen; false until known, and on any error. */
export function useGithubConnectAvailable(): boolean {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    let cancel = false;
    available ??= githubConnectAvailable().catch(() => {
      available = null;
      return false;
    });
    void available.then((value) => {
      if (!cancel) setOk(value);
    });
    return () => {
      cancel = true;
    };
  }, []);
  return ok;
}

/**
 * Back from GitHub: says how it went, once, and takes `?github=` off the
 * address so a reload does not say it again. `onConnected` runs on success.
 */
export function useGithubOutcome(onConnected?: () => void): void {
  // The latest callback, so the effect below runs once, on arrival, and still calls the current one.
  const latest = useRef(onConnected);
  useEffect(() => {
    latest.current = onConnected;
  });
  useEffect(() => {
    const url = new URL(window.location.href);
    const outcome = url.searchParams.get("github");
    const message = outcomeMessage(outcome);
    if (!message) return;
    url.searchParams.delete("github");
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`,
    );
    if (message.ok) {
      toast.success(message.text);
      latest.current?.();
    } else toast.error(message.text);
  }, []);
}
