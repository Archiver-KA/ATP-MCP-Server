/**
 * The verified caller crosses into the SDK only as an opaque handle, and the
 * raw bearer is stripped from the request the SDK sees.
 */
import { describe, expect, it } from "vitest";
import { createCallerHandoff, REDACTED_TOKEN } from "../../src/auth/index.ts";
import { forwardableRequest } from "../../src/transport/http.ts";
import type { AuthenticatedCaller } from "../../src/core/types.ts";

const caller: AuthenticatedCaller = {
  issuer: "https://issuer.test.invalid",
  subject: "user-1",
  clientId: "client-sinera",
  application: "sinera",
  scopes: new Set(["atp:read"]),
  expiresAt: 4_000_000_000,
};

describe("caller hand-off", () => {
  it("round-trips an issued caller and carries no bearer", () => {
    const handoff = createCallerHandoff();
    const authInfo = handoff.toAuthInfo({ caller, correlationId: "c-1" }, "https://mcp.test.invalid/mcp", "https://mcp.test.invalid/.well-known/oauth-protected-resource/mcp");
    expect(authInfo.token).toBe(REDACTED_TOKEN);
    expect(authInfo.resource?.href).toBe("https://mcp.test.invalid/mcp");
    expect(handoff.fromAuthInfo(authInfo)).toEqual({ caller, correlationId: "c-1" });
  });

  it("refuses forged, copied or foreign AuthInfo", () => {
    const handoff = createCallerHandoff();
    const other = createCallerHandoff();
    const issued = other.toAuthInfo({ caller, correlationId: "c-2" }, "https://mcp.test.invalid/mcp", "https://x.invalid/");
    expect(handoff.fromAuthInfo(issued)).toBeUndefined();
    expect(handoff.fromAuthInfo({ token: "t", clientId: "client-sinera", scopes: [], extra: { atpCaller: { caller, correlationId: "x" } } })).toBeUndefined();
    expect(handoff.fromAuthInfo({ token: "t", clientId: "c", scopes: [], extra: { atpCaller: caller } })).toBeUndefined();
    expect(handoff.fromAuthInfo(undefined)).toBeUndefined();
  });
});

describe("forwarded request", () => {
  it("drops Authorization, Cookie and framing headers but keeps the body and signal", async () => {
    const controller = new AbortController();
    const original = new Request("https://mcp.test.invalid/mcp", {
      method: "POST",
      headers: { authorization: "Bearer abc.def.ghi", cookie: "s=1", "content-type": "application/json", "content-length": "2" },
      body: "{}",
      signal: controller.signal,
    });
    const forwarded = forwardableRequest(original, new TextEncoder().encode("{}"));
    expect(forwarded.headers.get("authorization")).toBeNull();
    expect(forwarded.headers.get("cookie")).toBeNull();
    expect(forwarded.headers.get("content-type")).toBe("application/json");
    expect(await forwarded.text()).toBe("{}");
    controller.abort();
    expect(forwarded.signal.aborted).toBe(true);
  });
});
