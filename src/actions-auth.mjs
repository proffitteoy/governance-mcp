import { createPublicKey, verify } from "node:crypto";
import { deployment, serviceIdentity } from "./deployment.mjs";

const issuer = "https://token.actions.githubusercontent.com";
let keys;
let loadedAt = 0;
async function githubKeys() {
  if (keys && Date.now() - loadedAt < 300000) return keys;
  const response = await fetch(`${issuer}/.well-known/jwks`, {redirect:"error",signal:AbortSignal.timeout(10000)});
  if (!response.ok) throw Error("GitHub identity keys unavailable");
  const raw = await response.text();
  if (raw.length > 65536) throw Error("Oversized identity key response");
  keys = JSON.parse(raw).keys;
  loadedAt = Date.now();
  return keys;
}

// Only the deployed, main-branch production workflow can use this read identity.
// An Actions identity can inspect evidence, never dispatch or merge a PR.
export async function authenticateActions(token, {getKeys = githubKeys, released = deployment, now = Date.now()/1000} = {}) {
  try {
    if (released.environment !== "production" || !/^[a-f0-9]{40}$/.test(released.revision ?? "") ||
        typeof token !== "string" || token.length > 16384) return false;
    const parts = token.split(".");
    if (parts.length !== 3 || parts.some(p => !/^[\w-]+$/.test(p))) return false;
    const header = JSON.parse(Buffer.from(parts[0],"base64url"));
    const claim = JSON.parse(Buffer.from(parts[1],"base64url"));
    const path = `${serviceIdentity.repository}/.github/workflows/production-acceptance.yml@refs/heads/main`;
    const [owner,repository] = serviceIdentity.repository.split("/");
    const subjects = [`repo:${serviceIdentity.repository}:ref:refs/heads/main`,
      `repo:${owner}@${serviceIdentity.ownerId}/${repository}@${serviceIdentity.repositoryId}:ref:refs/heads/main`];
    if (header.alg !== "RS256" || typeof header.kid !== "string" || claim.iss !== issuer ||
        claim.aud !== serviceIdentity.audience || claim.repository !== serviceIdentity.repository ||
        claim.repository_id !== serviceIdentity.repositoryId || claim.repository_owner_id !== serviceIdentity.ownerId ||
        claim.ref !== "refs/heads/main" || !subjects.includes(claim.sub) ||
        claim.workflow_ref !== path || claim.workflow_sha !== released.revision ||
        !["workflow_run","workflow_dispatch"].includes(claim.event_name) ||
        !Number.isFinite(claim.exp) || claim.exp <= now || !Number.isFinite(claim.nbf) || claim.nbf > now + 30 ||
        !Number.isFinite(claim.iat) || claim.iat > now + 30 || now - claim.iat > 600) return false;
    const jwk = (await getKeys()).find(key => key.kid === header.kid && key.kty === "RSA" && key.use === "sig");
    return Boolean(jwk && verify("RSA-SHA256",Buffer.from(parts.slice(0,2).join(".")),
      createPublicKey({key:jwk,format:"jwk"}),Buffer.from(parts[2],"base64url")));
  } catch { return false; }
}
