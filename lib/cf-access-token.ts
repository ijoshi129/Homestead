import { createVerify } from "node:crypto";

// Pure Cloudflare Access token verification: no environment, no network, no
// secrets — just signature + claim checks. Kept separate from cf-access.ts so it
// can be unit-tested without the server-only runtime guard.

export type AccessCert = { kid: string; cert: string };

type AccessHeader = { alg?: string; kid?: string };
type AccessPayload = { aud?: string | string[]; iss?: string; exp?: number; nbf?: number; email?: string };

function decodeSegment(segment: string): unknown {
  return JSON.parse(Buffer.from(segment, "base64url").toString("utf8"));
}

// Returns the token's email when the signature, issuer, audience and expiry all
// check out against one of the supplied certs; otherwise null.
export function verifyAccessToken(options: {
  token: string;
  certs: AccessCert[];
  audience: string;
  issuer: string;
  now?: number;
}): { email: string } | null {
  const { token, certs, audience, issuer } = options;
  const now = options.now ?? Date.now();

  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, signatureB64] = parts;

  let header: AccessHeader;
  let payload: AccessPayload;
  try {
    header = decodeSegment(headerB64) as AccessHeader;
    payload = decodeSegment(payloadB64) as AccessPayload;
  } catch {
    return null;
  }
  if (header.alg !== "RS256" || !header.kid) return null;

  const cert = certs.find((entry) => entry.kid === header.kid);
  if (!cert) return null;

  let signatureValid = false;
  try {
    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    signatureValid = verifier.verify(cert.cert, Buffer.from(signatureB64, "base64url"));
  } catch {
    return null;
  }
  if (!signatureValid) return null;

  if (payload.iss !== issuer) return null;
  const audiences = Array.isArray(payload.aud) ? payload.aud : payload.aud ? [payload.aud] : [];
  if (!audiences.includes(audience)) return null;
  if (typeof payload.exp === "number" && now >= payload.exp * 1000) return null;
  if (typeof payload.nbf === "number" && now < payload.nbf * 1000 - 60_000) return null;
  if (!payload.email) return null;

  return { email: String(payload.email).trim().toLowerCase() };
}
