import assert from "node:assert/strict";
import test from "node:test";
import { createSign, generateKeyPairSync } from "node:crypto";
import { verifyAccessToken } from "../lib/cf-access-token";

const ISSUER = "https://team.cloudflareaccess.com";
const AUD = "0123456789abcdef";
const NOW = 1_700_000_000_000;

function keypair() {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return { pem: publicKey.export({ type: "spki", format: "pem" }).toString(), privateKey };
}

function signJwt(payload: Record<string, unknown>, privateKey: import("node:crypto").KeyObject, kid: string) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT", kid })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${body}`);
  signer.end();
  return `${header}.${body}.${signer.sign(privateKey).toString("base64url")}`;
}

const validPayload = { iss: ISSUER, aud: AUD, email: "Person@Example.com", exp: Math.floor(NOW / 1000) + 300 };

test("accepts a valid Access token and lower-cases the email", () => {
  const { pem, privateKey } = keypair();
  const token = signJwt(validPayload, privateKey, "kid1");
  const result = verifyAccessToken({ token, certs: [{ kid: "kid1", cert: pem }], audience: AUD, issuer: ISSUER, now: NOW });
  assert.deepEqual(result, { email: "person@example.com" });
});

test("rejects a token signed by a different key", () => {
  const signer = keypair();
  const attacker = keypair();
  const token = signJwt(validPayload, attacker.privateKey, "kid1");
  const result = verifyAccessToken({ token, certs: [{ kid: "kid1", cert: signer.pem }], audience: AUD, issuer: ISSUER, now: NOW });
  assert.equal(result, null);
});

test("rejects the wrong audience", () => {
  const { pem, privateKey } = keypair();
  const token = signJwt({ ...validPayload, aud: "someone-elses-app" }, privateKey, "kid1");
  assert.equal(verifyAccessToken({ token, certs: [{ kid: "kid1", cert: pem }], audience: AUD, issuer: ISSUER, now: NOW }), null);
});

test("rejects the wrong issuer", () => {
  const { pem, privateKey } = keypair();
  const token = signJwt({ ...validPayload, iss: "https://evil.cloudflareaccess.com" }, privateKey, "kid1");
  assert.equal(verifyAccessToken({ token, certs: [{ kid: "kid1", cert: pem }], audience: AUD, issuer: ISSUER, now: NOW }), null);
});

test("rejects an expired token", () => {
  const { pem, privateKey } = keypair();
  const token = signJwt({ ...validPayload, exp: Math.floor(NOW / 1000) - 10 }, privateKey, "kid1");
  assert.equal(verifyAccessToken({ token, certs: [{ kid: "kid1", cert: pem }], audience: AUD, issuer: ISSUER, now: NOW }), null);
});

test("rejects an unknown signing key id", () => {
  const { pem, privateKey } = keypair();
  const token = signJwt(validPayload, privateKey, "kid1");
  assert.equal(verifyAccessToken({ token, certs: [{ kid: "other-kid", cert: pem }], audience: AUD, issuer: ISSUER, now: NOW }), null);
});

test("rejects a token with no email claim", () => {
  const { pem, privateKey } = keypair();
  const { email: _omit, ...noEmail } = validPayload;
  const token = signJwt(noEmail, privateKey, "kid1");
  assert.equal(verifyAccessToken({ token, certs: [{ kid: "kid1", cert: pem }], audience: AUD, issuer: ISSUER, now: NOW }), null);
});
