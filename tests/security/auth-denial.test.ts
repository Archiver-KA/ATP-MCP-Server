/**
 * AUTH-01 / MCP-02 negative matrix for the OAuth resource server.
 * Every denial must: answer 401/403 with an RFC 6750/9728 challenge, emit an
 * audit event with a reason code only, and reach NOTHING downstream (no SDK
 * server instance, no chain read, no backend call). The presented bearer
 * string must never appear in a response body, header or audit event.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { SignJWT, exportSPKI, generateKeyPair } from "jose";
import {
  CLIENT_SINERA,
  ISSUER,
  RESOURCE_URL,
  createHarness,
  makeKey,
  mcpRequest,
  mint,
  nowSec,
  unsignedToken,
  verifierFor,
  type Harness,
  type KeyMaterial,
  type MintOptions,
} from "../helpers/auth-fixtures.ts";

const METADATA_URL = "https://mcp.test.invalid/.well-known/oauth-protected-resource/mcp";

let key: KeyMaterial;
let otherKey: KeyMaterial;

beforeAll(async () => {
  key = await makeKey("k1");
  otherKey = await makeKey("k1"); // same kid, different key material
});

interface Expectation {
  readonly status: 401 | 403;
  readonly error?: "invalid_token" | "insufficient_scope";
  readonly reasonCode: string;
}

async function expectDenied(harness: Harness, request: Request, secret: string | undefined, expected: Expectation): Promise<void> {
  const response = await harness.app.fetch(request);
  const body = await response.text();
  expect(response.status).toBe(expected.status);
  const challenge = response.headers.get("www-authenticate");
  expect(challenge).not.toBeNull();
  expect(challenge).toMatch(/^Bearer /);
  expect(challenge).toContain(`resource_metadata="${METADATA_URL}"`);
  if (expected.error === undefined) {
    expect(challenge).not.toContain("error=");
  } else {
    expect(challenge).toContain(`error="${expected.error}"`);
  }
  expect(JSON.parse(body)).toMatchObject({ error: { message: expected.reasonCode } });
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("x-correlation-id")).toMatch(/^[0-9a-f-]{36}$/);

  // Zero downstream effects.
  expect(harness.counters).toEqual({ chain: 0, backend: 0, serverFactory: 0, toolCalls: 0 });
  expect(harness.limiterKeys).toEqual([]);

  const denial = harness.audit.find((event) => event.event === "auth_denied");
  expect(denial?.reasonCode).toBe(expected.reasonCode);
  if (secret !== undefined) {
    const serializedAudit = JSON.stringify(harness.audit);
    // Check the whole token and its signature segment (the part an attacker would need).
    for (const fragment of [secret, secret.split(".")[2] ?? secret].filter((part) => part.length >= 8)) {
      expect(body).not.toContain(fragment);
      expect(challenge ?? "").not.toContain(fragment);
      expect(serializedAudit).not.toContain(fragment);
    }
  }
}

describe("bearer extraction", () => {
  it("missing token -> 401 without error code", async () => {
    const harness = createHarness({ verifier: verifierFor(key) });
    await expectDenied(harness, mcpRequest(), undefined, { status: 401, reasonCode: "TOKEN_MISSING" });
  });

  it("non-Bearer scheme -> 401 invalid_token", async () => {
    const token = await mint({ key });
    const harness = createHarness({ verifier: verifierFor(key) });
    await expectDenied(harness, mcpRequest({ headers: { authorization: `Basic ${token}` } }), token, {
      status: 401,
      error: "invalid_token",
      reasonCode: "AUTHORIZATION_SCHEME_UNSUPPORTED",
    });
  });

  it("malformed Bearer header -> 401 invalid_token", async () => {
    const token = await mint({ key });
    const harness = createHarness({ verifier: verifierFor(key) });
    await expectDenied(harness, mcpRequest({ headers: { authorization: `Bearer  ${token} extra` } }), token, {
      status: 401,
      error: "invalid_token",
      reasonCode: "AUTHORIZATION_HEADER_MALFORMED",
    });
  });

  it("two Authorization headers -> 401 even if both are valid", async () => {
    const token = await mint({ key });
    const harness = createHarness({ verifier: verifierFor(key) });
    const request = mcpRequest();
    request.headers.append("authorization", `Bearer ${token}`);
    request.headers.append("authorization", `Bearer ${token}`);
    await expectDenied(harness, request, token, { status: 401, error: "invalid_token", reasonCode: "AUTHORIZATION_HEADER_MULTIPLE" });
  });

  it("token in query string is refused (alone and alongside a valid header)", async () => {
    const token = await mint({ key });
    const alone = createHarness({ verifier: verifierFor(key) });
    await expectDenied(alone, mcpRequest({ url: `${RESOURCE_URL}?access_token=${token}` }), token, {
      status: 401,
      error: "invalid_token",
      reasonCode: "TOKEN_IN_QUERY",
    });
    const both = createHarness({ verifier: verifierFor(key) });
    await expectDenied(both, mcpRequest({ token, url: `${RESOURCE_URL}?access_token=${token}` }), token, {
      status: 401,
      error: "invalid_token",
      reasonCode: "TOKEN_IN_QUERY",
    });
  });

  it("garbage that is not a compact JWS -> 401", async () => {
    const harness = createHarness({ verifier: verifierFor(key) });
    await expectDenied(harness, mcpRequest({ token: "abcdefghijklmnop" }), "abcdefghijklmnop", {
      status: 401,
      error: "invalid_token",
      reasonCode: "TOKEN_MALFORMED",
    });
  });
});

describe("token validation", () => {
  const cases: ReadonlyArray<{ name: string; make: () => Promise<string>; reasonCode: string; status?: 401 | 403 }> = [
    { name: "expired", make: () => mint({ key, claims: { exp: nowSec() - 120, iat: nowSec() - 600 } }), reasonCode: "TOKEN_EXPIRED" },
    { name: "not yet valid (nbf)", make: () => mint({ key, claims: { nbf: nowSec() + 600 } }), reasonCode: "TOKEN_NOT_YET_VALID" },
    { name: "issued in the future (iat)", make: () => mint({ key, claims: { iat: nowSec() + 600 } }), reasonCode: "TOKEN_ISSUED_AT_INVALID" },
    { name: "wrong issuer", make: () => mint({ key, claims: { iss: "https://evil.test.invalid" } }), reasonCode: "TOKEN_ISSUER_INVALID" },
    { name: "issuer differing only by trailing slash", make: () => mint({ key, claims: { iss: `${ISSUER}/` } }), reasonCode: "TOKEN_ISSUER_INVALID" },
    { name: "wrong audience (string)", make: () => mint({ key, claims: { aud: "https://other.test.invalid/mcp" } }), reasonCode: "TOKEN_AUDIENCE_INVALID" },
    {
      name: "wrong audience (array without us)",
      make: () => mint({ key, claims: { aud: ["https://other.test.invalid/mcp", "https://mcp.test.invalid"] } }),
      reasonCode: "TOKEN_AUDIENCE_INVALID",
    },
    { name: "audience prefix-confusion", make: () => mint({ key, claims: { aud: `${RESOURCE_URL}-evil` } }), reasonCode: "TOKEN_AUDIENCE_INVALID" },
    { name: "missing audience", make: () => mint({ key, omit: ["aud"] }), reasonCode: "TOKEN_AUDIENCE_INVALID" },
    { name: "signed by an unknown key with the same kid", make: () => mint({ key: otherKey }), reasonCode: "TOKEN_SIGNATURE_INVALID" },
    { name: "missing sub", make: () => mint({ key, omit: ["sub"] }), reasonCode: "TOKEN_SUBJECT_INVALID" },
    { name: "oversized sub", make: () => mint({ key, claims: { sub: "x".repeat(300) } }), reasonCode: "TOKEN_SUBJECT_INVALID" },
    { name: "missing exp", make: () => mint({ key, omit: ["exp"] }), reasonCode: "TOKEN_EXPIRY_INVALID" },
    { name: "implausible lifetime", make: () => mint({ key, claims: { exp: nowSec() + 30 * 86_400 } }), reasonCode: "TOKEN_LIFETIME_EXCESSIVE" },
    { name: "missing client id", make: () => mint({ key, omit: ["client_id"] }), reasonCode: "TOKEN_CLIENT_MISSING" },
    { name: "client_id and azp disagree", make: () => mint({ key, claims: { azp: "client-dashboard" } }), reasonCode: "TOKEN_CLIENT_AMBIGUOUS" },
    { name: "scope and scp both present", make: () => mint({ key, claims: { scp: ["atp:read"] } }), reasonCode: "TOKEN_SCOPE_AMBIGUOUS" },
    { name: "non-access-token typ (ID token)", make: () => mint({ key, typ: "id+jwt" }), reasonCode: "TOKEN_TYPE_INVALID" },
    {
      name: "alg none",
      make: async () => unsignedToken({ iss: ISSUER, aud: RESOURCE_URL, sub: "u", client_id: CLIENT_SINERA, exp: nowSec() + 60 }),
      reasonCode: "TOKEN_MALFORMED",
    },
    { name: "unknown client", make: () => mint({ key, claims: { client_id: "client-unknown" } }), reasonCode: "CLIENT_NOT_REGISTERED", status: 403 },
  ];

  for (const testCase of cases) {
    it(`${testCase.name} -> ${testCase.status ?? 401} ${testCase.reasonCode}`, async () => {
      const token = await testCase.make();
      const harness = createHarness({ verifier: verifierFor(key) });
      const status = testCase.status ?? 401;
      await expectDenied(harness, mcpRequest({ token }), token, {
        status,
        ...(status === 401 ? { error: "invalid_token" as const } : {}),
        reasonCode: testCase.reasonCode,
      });
    });
  }

  it("alg none with a non-empty fake signature segment is still refused", async () => {
    const token = `${unsignedToken({ iss: ISSUER, aud: RESOURCE_URL, sub: "u", client_id: CLIENT_SINERA, exp: nowSec() + 60 })}AAAA`;
    const harness = createHarness({ verifier: verifierFor(key) });
    await expectDenied(harness, mcpRequest({ token }), token, { status: 401, error: "invalid_token", reasonCode: "TOKEN_ALGORITHM_REJECTED" });
  });

  it("HS256 signed with the issuer's public key as the secret (alg confusion) is refused", async () => {
    const { publicKey } = await generateKeyPair("RS256", { extractable: true });
    const pem = await exportSPKI(publicKey);
    const token = await new SignJWT({ iss: ISSUER, aud: RESOURCE_URL, sub: "u", client_id: CLIENT_SINERA, scope: "atp:read" })
      .setProtectedHeader({ alg: "HS256", kid: "k1" })
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(new TextEncoder().encode(pem));
    const harness = createHarness({ verifier: verifierFor(key) });
    await expectDenied(harness, mcpRequest({ token }), token, { status: 401, error: "invalid_token", reasonCode: "TOKEN_ALGORITHM_REJECTED" });
  });

  it("an empty client registry denies every otherwise-valid token", async () => {
    const token = await mint({ key });
    const harness = createHarness({ verifier: verifierFor(key, new Map()) });
    await expectDenied(harness, mcpRequest({ token }), token, { status: 403, reasonCode: "CLIENT_NOT_REGISTERED" });
  });

  it("a valid token with none of this resource's scopes -> 403 insufficient_scope", async () => {
    const token = await mint({ key, claims: { scope: "openid profile" } });
    const harness = createHarness({ verifier: verifierFor(key) });
    await expectDenied(harness, mcpRequest({ token }), token, { status: 403, error: "insufficient_scope", reasonCode: "SCOPE_INSUFFICIENT" });
    const response = await harness.app.fetch(mcpRequest({ token }));
    expect(response.headers.get("www-authenticate")).toContain('scope="atp:read"');
  });
});

describe("accepted variants (control group)", () => {
  const variants: ReadonlyArray<[string, Omit<MintOptions, "key">]> = [
    ["typ absent", { typ: null }],
    ["typ JWT", { typ: "JWT" }],
    ["scp array instead of scope", { claims: { scope: undefined, scp: ["atp:read"] } }],
    ["azp instead of client_id", { omit: ["client_id"], claims: { azp: CLIENT_SINERA } }],
    ["aud array containing us", { claims: { aud: ["https://other.test.invalid", RESOURCE_URL] } }],
  ];
  it.each(variants)("%s is accepted and reaches the SDK handler", async (_name, variant) => {
    const token = await mint({ key, ...variant });
    const harness = createHarness({ verifier: verifierFor(key) });
    const response = await harness.app.fetch(mcpRequest({ token }));
    expect(response.status).toBe(200);
    expect(harness.counters.serverFactory).toBe(1);
    expect(harness.callers[0]?.application).toBe("sinera");
  });
});
