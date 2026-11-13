/**
 * Fail-closed startup configuration: every invalid input names the variable
 * and never echoes the supplied value.
 */
import { describe, expect, it } from "vitest";
import { ConfigError, describeConfig, loadConfig } from "../../src/config.ts";

const SECRET_TOKEN = "svc-token-THIS-MUST-NEVER-BE-PRINTED-0123456789";
const SECRET_SALT = "salt-THIS-MUST-NEVER-BE-PRINTED";
const RPC_KEY = "rpckeyTHISMUSTNEVERBEPRINTED";

function baseEnv(): Record<string, string | undefined> {
  return {
    ATP_MCP_RESOURCE_URL: "https://mcp.test.invalid/mcp",
    ATP_MCP_AUTH_ISSUER: "https://issuer.test.invalid",
    ATP_MCP_AUTH_JWKS_URL: "https://issuer.test.invalid/.well-known/jwks.json",
    ATP_MCP_RPC_URL: `https://rpc.test.invalid/v2/${RPC_KEY}`,
    ATP_MCP_LOG_SUBJECT_SALT: SECRET_SALT,
    ATP_MCP_CLIENTS: JSON.stringify({ "client-a": { application: "sinera" } }),
  };
}

function failure(env: Record<string, string | undefined>): ConfigError {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) return error;
    throw error;
  }
  throw new Error("expected loadConfig to throw");
}

describe("loadConfig", () => {
  it("loads a minimal valid configuration with safe defaults", () => {
    const config = loadConfig(baseEnv());
    expect(config.http.resource).toEqual({ url: "https://mcp.test.invalid/mcp", path: "/mcp", origin: "https://mcp.test.invalid" });
    expect(config.auth.audience).toBe("https://mcp.test.invalid/mcp");
    expect(config.auth.algorithms).toEqual(["ES256", "RS256", "EdDSA"]);
    expect(config.http.allowedHosts).toEqual(["mcp.test.invalid"]);
    expect(config.http.allowedOrigins).toEqual([]);
    expect(config.http.maxBodyBytes).toBe(65_536);
    expect(config.backends).toEqual({ sinera: null, dashboard: null });
    expect([...config.preflightEnabledApps]).toEqual([]);
    expect([...config.executionEnabledApps]).toEqual([]);
    expect(config.listenHost).toBe("127.0.0.1");
    expect(config.auth.clients.get("client-a")).toEqual({ application: "sinera" });
  });

  it("canonicalizes a trailing slash away from the resource URL", () => {
    const config = loadConfig({ ...baseEnv(), ATP_MCP_RESOURCE_URL: "https://mcp.test.invalid/" });
    expect(config.http.resource).toEqual({ url: "https://mcp.test.invalid", path: "/", origin: "https://mcp.test.invalid" });
  });

  it("an absent client registry is valid and empty (every token denied)", () => {
    const env = baseEnv();
    delete env["ATP_MCP_CLIENTS"];
    expect(loadConfig(env).auth.clients.size).toBe(0);
  });

  it.each([
    ["RESOURCE_URL", undefined, "is required"],
    ["RESOURCE_URL", "http://mcp.test.invalid/mcp", "https"],
    ["RESOURCE_URL", "https://mcp.test.invalid/mcp?x=1", "query"],
    ["RESOURCE_URL", "https://mcp.test.invalid/healthz", "collide"],
    ["AUTH_ISSUER", "http://issuer.test.invalid", "https"],
    ["AUTH_JWKS_URL", "http://localhost/jwks", "https"],
    ["AUTH_ALGORITHMS", "none", "unsupported"],
    ["AUTH_ALGORITHMS", "ES256,HS256", "unsupported"],
    ["CLIENTS", "{not json", "JSON"],
    ["CLIENTS", JSON.stringify({ a: { application: "root" } }), "sinera or dashboard"],
    ["CLIENTS", JSON.stringify({ a: { application: "sinera", tenant: "x" } }), "Unrecognized"],
    ["MAX_BODY_BYTES", "99999999", "between"],
    ["MAX_BODY_BYTES", "1e3", "integer"],
    ["RPC_URL", `https://user:${RPC_KEY}@rpc.test.invalid`, "userinfo"],
    ["ALLOWED_ORIGINS", "https://*.test.invalid", "exact origins"],
    ["ALLOWED_ORIGINS", "https://app.test.invalid/path", "exact origins"],
    ["ALLOWED_HOSTS", "evil.test.invalid/x", "hostname"],
    ["PREFLIGHT_ENABLED_APPS", "everything", "sinera or dashboard"],
    ["EXECUTION_ENABLED_APPS", "sinera", "backend is not configured"],
    ["HOST", "example.com", "IP literal"],
  ] as const)("%s=%s is rejected", (name, value, reason) => {
    const error = failure({ ...baseEnv(), [`ATP_MCP_${name}`]: value });
    expect(error.variable).toBe(`ATP_MCP_${name}`);
    expect(error.message).toContain(reason);
    if (value !== undefined && value.length > 6) expect(error.message).not.toContain(value);
    expect(error.message).not.toContain(RPC_KEY);
  });

  it("backend URL and token must be configured together, over https", () => {
    expect(failure({ ...baseEnv(), ATP_MCP_SINERA_BACKEND_URL: "https://backend.test.invalid" }).variable).toBe("ATP_MCP_SINERA_BACKEND_TOKEN");
    expect(failure({ ...baseEnv(), ATP_MCP_DASHBOARD_BACKEND_TOKEN: SECRET_TOKEN }).variable).toBe("ATP_MCP_DASHBOARD_BACKEND_URL");
    const insecure = failure({ ...baseEnv(), ATP_MCP_SINERA_BACKEND_URL: "http://backend.test.invalid", ATP_MCP_SINERA_BACKEND_TOKEN: SECRET_TOKEN });
    expect(insecure.variable).toBe("ATP_MCP_SINERA_BACKEND_URL");
    const weak = failure({ ...baseEnv(), ATP_MCP_SINERA_BACKEND_URL: "https://backend.test.invalid", ATP_MCP_SINERA_BACKEND_TOKEN: "short" });
    expect(weak.variable).toBe("ATP_MCP_SINERA_BACKEND_TOKEN");
    expect(weak.message).not.toContain("short");
  });

  it("describeConfig never contains secrets or the RPC path", () => {
    const config = loadConfig({
      ...baseEnv(),
      ATP_MCP_SINERA_BACKEND_URL: "https://backend.test.invalid",
      ATP_MCP_SINERA_BACKEND_TOKEN: SECRET_TOKEN,
      ATP_MCP_EXECUTION_ENABLED_APPS: "sinera",
    });
    const described = JSON.stringify(describeConfig(config));
    expect(described).not.toContain(SECRET_TOKEN);
    expect(described).not.toContain(SECRET_SALT);
    expect(described).not.toContain(RPC_KEY);
    expect(described).toContain('"executionEnabledApps":["sinera"]');
  });

  it("describeConfig reports the RPC endpoint only as configured, never its host or path (F9)", () => {
    const hostKey = "hostkeyABCDEF0123456789";
    const pathKey = "pathkeyZYXWVU9876543210";
    const config = loadConfig({ ...baseEnv(), ATP_MCP_RPC_URL: `https://${hostKey}.bsc-testnet.rpc.invalid/v1/${pathKey}` });
    const description = describeConfig(config);
    const described = JSON.stringify(description);
    expect(described).not.toContain(hostKey);
    expect(described).not.toContain(pathKey);
    expect(described).not.toContain("rpc.invalid");
    expect(description["rpcConfigured"]).toBe(true);
    expect(Object.keys(description)).not.toContain("rpcOrigin");
  });

  it("AUTH_ISSUER outside the caller-identity grammar is refused at startup", () => {
    const error = failure({ ...baseEnv(), ATP_MCP_AUTH_ISSUER: `https://issuer.test.invalid/${"x".repeat(300)}` });
    expect(error.variable).toBe("ATP_MCP_AUTH_ISSUER");
  });
});
