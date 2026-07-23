import "server-only";
import { verifyAccessToken, type AccessCert } from "./cf-access-token";

// Optional single sign-on via Cloudflare Access. When CF_ACCESS_TEAM_DOMAIN and
// CF_ACCESS_AUD are set, a request that carries a valid, signed Access token
// (Cf-Access-Jwt-Assertion) can be logged in without the app's own password
// screen. We verify the RS256 signature against the team's published certs and
// check the audience + issuer, so a request that did not pass through Cloudflare
// (e.g. straight to the LAN address) has no valid token and cannot use this path.

function teamHost(): string | null {
  const raw = process.env.CF_ACCESS_TEAM_DOMAIN?.trim();
  if (!raw) return null;
  const host = raw.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  return host.includes(".") ? host : `${host}.cloudflareaccess.com`;
}

export function cfAccessConfigured(): boolean {
  return Boolean(teamHost() && process.env.CF_ACCESS_AUD?.trim());
}

export function cfAccessLogoutUrl(): string | null {
  const host = teamHost();
  return host ? `https://${host}/cdn-cgi/access/logout` : null;
}

let cachedCerts: { host: string; fetchedAt: number; certs: AccessCert[] } | null = null;
const CERT_TTL_MS = 60 * 60_000;

async function fetchCerts(host: string): Promise<AccessCert[]> {
  if (cachedCerts && cachedCerts.host === host && Date.now() - cachedCerts.fetchedAt < CERT_TTL_MS) {
    return cachedCerts.certs;
  }
  const response = await fetch(`https://${host}/cdn-cgi/access/certs`, { cache: "no-store" });
  if (!response.ok) throw new Error(`Access cert fetch failed: ${response.status}`);
  const data = (await response.json()) as { public_certs?: AccessCert[] };
  const certs = Array.isArray(data.public_certs) ? data.public_certs : [];
  cachedCerts = { host, fetchedAt: Date.now(), certs };
  return certs;
}

export async function verifyAccessJwt(token: string | undefined | null): Promise<{ email: string } | null> {
  const host = teamHost();
  const audience = process.env.CF_ACCESS_AUD?.trim();
  if (!host || !audience || !token) return null;
  try {
    const certs = await fetchCerts(host);
    return verifyAccessToken({ token, certs, audience, issuer: `https://${host}`, now: Date.now() });
  } catch {
    return null;
  }
}
