/**
 * Who may fetch a copy: the workflow of one private GitHub repository. GitHub signs a token for
 * each run that says which repository it is and what started it, so there is no password that
 * could get out. https://docs.github.com/en/actions/reference/security/oidc
 */
import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from "jose";

const ISSUER = "https://token.actions.githubusercontent.com";
/** The run asks GitHub for a token with this name in it, so one made for another site is no use here. */
const AUDIENCE = "aperture-backup";

/** What jose says when the keys could not be read. Then nothing is known about the token. */
const NO_KEYS = ["ERR_JOSE_GENERIC", "ERR_JWKS_TIMEOUT", "ERR_JWKS_INVALID"];

let keys: JWTVerifyGetKey | undefined;
const githubKeys = () => (keys ??= createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks`)));

export type Refusal = { status: 401 | 403 | 503; error: string };

/** Null when this run may have the copy; else why not, in words for its log. */
export async function refuseCaller(
  authorization: string | null,
  repository: string,
  getKey: JWTVerifyGetKey = githubKeys(),
): Promise<Refusal | null> {
  const token = /^Bearer (\S+)$/.exec(authorization ?? "")?.[1];
  if (!token) return { status: 401, error: "A copy is only given to a run on GitHub." };
  let run: Record<string, unknown>;
  try {
    const { payload } = await jwtVerify(token, getKey, {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ["RS256"],
      requiredClaims: ["iat", "exp"],
    });
    run = payload;
  } catch (error) {
    if (error instanceof errors.JOSEError && !NO_KEYS.includes(error.code))
      return { status: 401, error: "GitHub did not make this token for a copy of this site." };
    return { status: 503, error: "GitHub's keys could not be read just now. Try again." };
  }
  if (String(run.repository_id) !== repository)
    return { status: 403, error: "This site gives its copies to another repository." };
  if (run.repository_visibility !== "private")
    return { status: 403, error: "The repository is not private, so it gets no copy." };
  if (run.ref !== "refs/heads/main")
    return { status: 403, error: "Only the workflow on the branch main gets a copy." };
  if (run.event_name !== "schedule" && run.event_name !== "workflow_dispatch")
    return { status: 403, error: "Only a run by schedule or by hand gets a copy." };
  return null;
}
