import { createServerFn } from "@tanstack/react-start";

/** Which sign-ins this site has: Google of its own, and Google and X behind Grok's. */
export const getDirectGoogleMode = createServerFn({ method: "GET" }).handler(async () => {
  const { directGoogleEnabled, brokerAuthEnabled } = await import("@/lib/auth/server");
  return { direct: directGoogleEnabled, broker: brokerAuthEnabled };
});
