/**
 * F1a: one caller-identity grammar. The token verifier (src/auth) and the
 * backend adapter's caller pre-flight (src/adapters/app) apply the SAME
 * constant from src/core/references.ts, so a caller the verifier accepts can
 * always be asserted to a backend, and a value the adapter would refuse is
 * already denied at verification (401, zero downstream calls).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { isAtpError } from "../../src/core/errors.ts";
import * as core from "../../src/core/references.ts";
import * as auth from "../../src/auth/index.ts";
import * as adapter from "../../src/adapters/app/index.ts";
import { createHttpApplicationBackend } from "../../src/adapters/app/index.ts";
import { CLIENT_SINERA, ISSUER, makeKey, mcpRequest, mint, modernBody, verifierFor, type KeyMaterial } from "../helpers/auth-fixtures.ts";
import { BASE_URL, JOB_REF, SERVICE_TOKEN, captureError, createFakeFetch, jobBody, jsonResponse } from "../helpers/backend-fake.ts";
import { OWNED_JOB, REQUEST_ID, createStack } from "../helpers/e2e-stack.ts";

function at(value: unknown, ...path: string[]): unknown {
  let current = value;
  for (const name of path) {
    if (typeof current !== "object" || current === null || !Object.hasOwn(current, name)) return undefined;
    current = Reflect.get(current, name);
  }
  return current;
}

/** The rejection of `promise`, or undefined when it resolves. */
async function settle(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error;
  }
}

let key: KeyMaterial;
beforeAll(async () => {
  key = await makeKey("k1");
});

describe("caller identity grammar has a single source", () => {
  it("the verifier and the adapter use the very same core constant", () => {
    expect(auth.CALLER_IDENTITY_PATTERN).toBe(core.CALLER_IDENTITY_PATTERN);
    expect(adapter.CALLER_FIELD_PATTERN).toBe(core.CALLER_IDENTITY_PATTERN);
  });

  it("the OpenAPI CallerAssertion fields carry the same pattern and bound", () => {
    const document: unknown = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "schemas", "application-adapter-api-v1.openapi.json"), "utf8"));
    for (const field of ["issuer", "subject", "clientId"]) {
      const schema = at(document, "components", "schemas", "CallerAssertion", "properties", field);
      expect(at(schema, "pattern"), field).toBe(core.CALLER_IDENTITY_PATTERN.source);
      expect(at(schema, "maxLength"), field).toBe(core.MAX_CALLER_IDENTITY_LENGTH);
    }
  });

  it("the grammar is visible ASCII without spaces, bounded", () => {
    for (const bad of ["", "user 42", " user", "user ", "a\tb", "a\r\nb", "ü", "x".repeat(core.MAX_CALLER_IDENTITY_LENGTH + 1)]) {
      expect(core.isCallerIdentity(bad), JSON.stringify(bad)).toBe(false);
    }
    for (const good of ["u", "user-42", "auth0|abc", "x".repeat(core.MAX_CALLER_IDENTITY_LENGTH)]) {
      expect(core.isCallerIdentity(good), good).toBe(true);
    }
  });
});

describe("verifier acceptance === adapter acceptance (differential)", () => {
  const subjects = ["user-42", "user 42", "a b c", "tab\tsub", "x".repeat(core.MAX_CALLER_IDENTITY_LENGTH), "x".repeat(core.MAX_CALLER_IDENTITY_LENGTH + 1)];
  for (const subject of subjects) {
    it(`subject ${JSON.stringify(subject.length > 20 ? `${subject.slice(0, 8)}…(${subject.length})` : subject)}`, async () => {
      const verifier = verifierFor(key);
      let verified: Awaited<ReturnType<typeof verifier.verify>> | undefined;
      let reasonCode: string | undefined;
      try {
        verified = await verifier.verify(await mint({ key, claims: { sub: subject } }));
      } catch (error) {
        reasonCode = isAtpError(error) ? error.reasonCode : "NOT_AN_ATP_ERROR";
      }
      const fake = createFakeFetch(() => jsonResponse(200, jobBody()));
      const backend = createHttpApplicationBackend({ application: "sinera", baseUrl: BASE_URL, serviceToken: SERVICE_TOKEN, fetch: fake.fetch });
      const adapterError = await settle(backend.getExecutionAttempt({ issuer: ISSUER, subject, clientId: CLIENT_SINERA }, JOB_REF));
      const adapterAccepts = fake.requests.length === 1;
      expect(verified !== undefined, `verifier accepted (${reasonCode ?? "ok"})`).toBe(adapterAccepts);
      if (verified === undefined) expect(reasonCode).toBe("TOKEN_SUBJECT_INVALID");
      else expect(adapterError).toBeUndefined();
    });
  }

  it("a client id outside the grammar is refused at verification with the client-id code", async () => {
    const verifier = verifierFor(key, new Map([["client a", { application: "sinera" }]]));
    const error = await captureError(verifier.verify(await mint({ key, claims: { client_id: "client a" } })));
    expect(error).toMatchObject({ category: "UNAUTHENTICATED", reasonCode: "TOKEN_CLIENT_MALFORMED" });
  });
});

describe("e2e: a token whose sub has an inner space", () => {
  it("→ 401 TOKEN_SUBJECT_INVALID with zero backend and chain calls", async () => {
    const stack = await createStack({ execution: true, preflight: true });
    const token = await mint({ key: stack.key, claims: { client_id: CLIENT_SINERA, scope: "atp:read atp:preflight atp:execute", sub: "user 42" } });
    const response = await stack.app.fetch(
      mcpRequest({
        token,
        headers: { "mcp-method": "tools/call", "mcp-name": "atp_request_authorized_execution" },
        body: modernBody("tools/call", { name: "atp_request_authorized_execution", arguments: { jobRef: OWNED_JOB, requestId: REQUEST_ID } }),
      }),
    );
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain('error_description="TOKEN_SUBJECT_INVALID"');
    expect(await response.json()).toMatchObject({ error: { message: "TOKEN_SUBJECT_INVALID" } });
    expect(stack.backend.requests).toHaveLength(0);
    expect(stack.rpcCalls()).toBe(0);
  });
});
