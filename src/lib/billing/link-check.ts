/**
 * Why a connection to a model host failed, and what to do. A TLS error from
 * Node is a code on `error.cause` ("CERT_HAS_EXPIRED"). A slow answer is a
 * time, not a certificate. Pure.
 */

const TLS: Record<string, { why: string; fix: string }> = {
  CERT_HAS_EXPIRED: {
    why: "The server's certificate has expired.",
    fix: "The provider has to renew it. If they published a new address, put that in Settings.",
  },
  DEPTH_ZERO_SELF_SIGNED_CERT: {
    why: "The server offered a certificate it signed itself.",
    fix: "Use the provider's public https address. A self-signed certificate is not accepted.",
  },
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: {
    why: "The certificate's signer is not trusted.",
    fix: "The provider may have changed who signs their certificate. Use the hostname they publish now.",
  },
  ERR_TLS_CERT_ALTNAME_INVALID: {
    why: "The certificate is for a different hostname.",
    fix: "The address does not match the name on the certificate. Use their hostname, not an IP or an old alias.",
  },
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: {
    why: "The chain up to a trusted authority is missing.",
    fix: "The certificate they sent is incomplete. That is on their side, often just after they publish a new one.",
  },
  EPROTO: {
    why: "The handshake failed before a certificate was agreed.",
    fix: "The endpoint may require a newer TLS, or it is not an HTTPS API. Use the https address from their current docs.",
  },
};

function causeCode(error: unknown): string {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && code) return code;
    current = (current as { cause?: unknown }).cause;
  }
  return "";
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return typeof error === "string" ? error : "";
}

/** The TLS failure, in one or two sentences, or null when this is not one. */
export function explainTls(error: unknown): string | null {
  const known = TLS[causeCode(error)];
  if (known) return `${known.why} ${known.fix}`;
  const text = messageOf(error);
  if (/certificate|ssl|tls|handshake/i.test(text)) {
    return "The TLS handshake failed. Check the provider's status page for a new certificate or a new API address, then update the endpoint in Settings.";
  }
  return null;
}

/** A model the provider no longer serves, or null. */
export function explainModel(error: unknown): string | null {
  const text = messageOf(error);
  if (!/not found|does not exist|unknown model|no such model|retired|deprecated/i.test(text))
    return null;
  return `${text} The provider may have renamed or retired this model. In Settings, open the model list and pick one they offer now.`;
}

/** A slow but successful test. Null under 8 seconds: a short answer needs no advice. */
export function explainSlow(ms: number): string | null {
  if (!Number.isFinite(ms) || ms < 8_000) return null;
  const seconds = Math.round(ms / 1000);
  return `It took ${seconds} s. That is the model or the distance to it, not the certificate. Pick a smaller model, or an endpoint closer to you.`;
}

/**
 * The line a live turn shows. A handshake or a retired model replaces the
 * raw "fetch failed". Anything else stays the error's own message.
 */
export function failureLine(error: unknown, fallback: string): string {
  return (
    explainTls(error) ??
    explainModel(error) ??
    (error instanceof Error && error.message ? error.message : fallback)
  );
}
