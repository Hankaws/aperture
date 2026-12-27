import { GROK_PROVIDERS } from "./providers.ts";

// Keep the hosted client's original registration across the Better Auth upgrade.
// Other clients retain Better Auth's default, including dynamic sandbox hosts.
const hosted = "https://aperturesais.grok.me";
const legacy = "/api/auth/oauth2/callback/";

export function grokRedirectURI(base: string | undefined, id: string) {
  if (!base || new URL(base).origin !== hosted) return undefined;
  return hosted + legacy + id;
}

// Dispatch internally so the browser never has to forward the code or state.
// Better Auth still validates state, PKCE and the provider and sets the cookie.
export function grokCallback(request: Request, configuredBase?: string) {
  const url = new URL(request.url);
  // TLS may terminate at the proxy. Use the same configured public origin as
  // the authorization request, never a forwarded header. Only rewrite the path.
  if (
    request.method !== "GET" ||
    (configuredBase ? new URL(configuredBase).origin : url.origin) !== hosted
  )
    return request;
  const match = GROK_PROVIDERS.find(({ providerId }) => url.pathname === legacy + providerId);
  if (!match) return request;
  url.pathname = "/api/auth/callback/" + match.providerId;
  return new Request(url, request);
}
