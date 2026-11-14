/**
 * Cross-layer wiring of src/main.ts: which backend each application gets,
 * and configuration that would otherwise only fail opaquely at startup.
 */
import { describe, expect, it } from "vitest";
import { AtpError } from "../../src/core/errors.ts";
import { ConfigError, loadConfig } from "../../src/config.ts";
import { buildBackends } from "../../src/main.ts";
import { createFakeFetch, jsonResponse, CALLER } from "../helpers/backend-fake.ts";
import { e2eEnv } from "../helpers/e2e-stack.ts";

function withoutSineraBackend(): Record<string, string> {
  const env = e2eEnv();
  delete env["ATP_MCP_SINERA_BACKEND_URL"];
  delete env["ATP_MCP_SINERA_BACKEND_TOKEN"];
  return env;
}

describe("buildBackends", () => {
  it("constructs the HTTP backend only for the application whose origin AND credential are configured", async () => {
    const fake = createFakeFetch(() => jsonResponse(500, {}));
    const backends = buildBackends(loadConfig(e2eEnv()), { backendFetch: fake.fetch });
    expect(backends.sinera.available).toBe(true);
    expect(backends.sinera.application).toBe("sinera");
    expect(backends.dashboard.available).toBe(false);
    expect(backends.dashboard.application).toBe("dashboard");
    await expect(backends.dashboard.getExecutionAttempt(CALLER, "job.a-1")).rejects.toMatchObject({
      category: "BLOCKED_INTEGRATION",
      reasonCode: "DASHBOARD_BACKEND_CONTRACT_NOT_CONFIGURED",
    });
    expect(fake.requests).toHaveLength(0);
  });

  it("with no backend configured every application is blocked and nothing is fetched", async () => {
    const fake = createFakeFetch(() => jsonResponse(500, {}));
    const backends = buildBackends(loadConfig(withoutSineraBackend()), { backendFetch: fake.fetch });
    for (const backend of [backends.sinera, backends.dashboard]) {
      expect(backend.available).toBe(false);
      await expect(backend.requestAuthorizedExecution(CALLER, { jobRef: "job.a-1", requestId: "req-00000001" })).rejects.toBeInstanceOf(AtpError);
    }
    expect(fake.requests).toHaveLength(0);
  });

  it("gates cannot be enabled for an application without a backend", () => {
    const env = { ...withoutSineraBackend(), ATP_MCP_EXECUTION_ENABLED_APPS: "sinera" };
    expect(() => loadConfig(env)).toThrow(ConfigError);
  });
});

describe("backend origin configuration (regression)", () => {
  it("a backend URL with a path is a named ConfigError, not an opaque startup crash in the adapter", () => {
    const env = { ...e2eEnv(), ATP_MCP_SINERA_BACKEND_URL: "https://backend.e2e.test/api" };
    let caught: unknown;
    try {
      loadConfig(env);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConfigError);
    if (caught instanceof ConfigError) {
      expect(caught.variable).toBe("ATP_MCP_SINERA_BACKEND_URL");
      expect(caught.message).not.toContain("backend.e2e.test");
    }
    // A trailing slash is still the bare origin.
    expect(loadConfig({ ...e2eEnv(), ATP_MCP_SINERA_BACKEND_URL: "https://backend.e2e.test/" }).backends.sinera?.baseUrl.origin).toBe(
      "https://backend.e2e.test",
    );
  });
});
