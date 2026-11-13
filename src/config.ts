/**
 * Operator configuration. The ONLY module (besides src/main.ts) that reads the
 * process environment, and it does so through an injected record so tests
 * never touch `process.env`.
 *
 * Fail-closed: any missing, malformed or contradictory variable throws a
 * ConfigError at startup naming the variable. Error messages never echo the
 * supplied value (values may be credentials or credential-bearing URLs).
 */
import { z } from "zod";
import { APPLICATIONS, type Application } from "./core/types.ts";
import { isCallerIdentity, MAX_CALLER_IDENTITY_LENGTH } from "./core/references.ts";

const PREFIX = "ATP_MCP_";

/** Hard ceiling for MAX_BODY_BYTES; a larger operator value is a misconfiguration, not a request. */
export const MAX_BODY_BYTES_HARD_CAP = 1_048_576;
export const DEFAULT_MAX_BODY_BYTES = 65_536;
export const DEFAULT_ALGORITHMS = ["ES256", "RS256", "EdDSA"] as const;

/**
 * Asymmetric JWS algorithms only. Symmetric (HS*) algorithms are excluded on
 * purpose: a resource server holding a shared secret could mint tokens, and
 * HS* with a public key as the "secret" is the classic alg-confusion attack.
 */
export const SUPPORTED_ALGORITHMS = [
  "ES256",
  "ES384",
  "ES512",
  "RS256",
  "RS384",
  "RS512",
  "PS256",
  "PS384",
  "PS512",
  "EdDSA",
  "Ed25519",
] as const;
export type JwsAlgorithm = (typeof SUPPORTED_ALGORITHMS)[number];

export class ConfigError extends Error {
  readonly variable: string;
  constructor(variable: string, reason: string) {
    super(`Invalid configuration: ${PREFIX}${variable}: ${reason}`);
    this.name = "ConfigError";
    this.variable = `${PREFIX}${variable}`;
  }
}

export interface ClientRegistration {
  readonly application: Application;
}

/** Canonical identity of this protected resource (RFC 9728 `resource`, RFC 8707 audience). */
export interface ResourceIdentity {
  /** Canonical URL string: origin + path, no trailing slash, no query/fragment. */
  readonly url: string;
  /** Path the MCP endpoint is served on ("/" when the resource URL has no path). */
  readonly path: string;
  readonly origin: string;
}

export interface HttpConfig {
  readonly resource: ResourceIdentity;
  readonly issuer: string;
  /** Lowercase `hostname` or `hostname:port` entries. */
  readonly allowedHosts: readonly string[];
  /** Exact serialized origins (scheme://host[:port]). */
  readonly allowedOrigins: readonly string[];
  readonly maxBodyBytes: number;
}

export interface AuthConfig {
  readonly issuer: string;
  readonly audience: string;
  readonly jwksUrl: URL;
  readonly algorithms: readonly JwsAlgorithm[];
  readonly clients: ReadonlyMap<string, ClientRegistration>;
  readonly clockToleranceSec: number;
}

export interface BackendConfig {
  readonly baseUrl: URL;
  /** Service credential for the owning backend. Never logged, never returned. */
  readonly serviceToken: string;
}

export interface AppConfig {
  readonly http: HttpConfig;
  readonly auth: AuthConfig;
  /** May carry a provider key in its path: treat the whole URL as secret. */
  readonly rpcUrl: URL;
  readonly backends: Readonly<Record<Application, BackendConfig | null>>;
  readonly preflightEnabledApps: ReadonlySet<Application>;
  readonly executionEnabledApps: ReadonlySet<Application>;
  readonly rateLimitPerMinute: number;
  readonly listenHost: string;
  readonly listenPort: number;
  readonly logSubjectSalt: string;
}

type Env = Record<string, string | undefined>;

function raw(env: Env, name: string): string | undefined {
  const value = env[`${PREFIX}${name}`];
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function required(env: Env, name: string): string {
  const value = raw(env, name);
  if (value === undefined) throw new ConfigError(name, "is required");
  return value;
}

function parseWith<T>(name: string, schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    const where = issue !== undefined && issue.path.length > 0 ? ` at ${issue.path.join(".")}` : "";
    throw new ConfigError(name, `${issue?.message ?? "is invalid"}${where}`);
  }
  return result.data;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function parseUrl(name: string, value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError(name, "must be an absolute URL");
  }
  // Credentials in userinfo would end up in logs, proxies and Referer-like
  // channels; a credential belongs in a dedicated secret variable.
  if (url.username !== "" || url.password !== "") throw new ConfigError(name, "must not contain userinfo credentials");
  if (url.hash !== "") throw new ConfigError(name, "must not contain a fragment");
  return url;
}

function httpsUrl(name: string, value: string, options: { allowLoopbackHttp?: boolean } = {}): URL {
  const url = parseUrl(name, value);
  if (url.protocol === "https:") return url;
  if (options.allowLoopbackHttp === true && url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname)) return url;
  throw new ConfigError(name, options.allowLoopbackHttp === true ? "must use https (http only for localhost)" : "must use https");
}

function resourceIdentity(value: string): ResourceIdentity {
  const url = httpsUrl("RESOURCE_URL", value, { allowLoopbackHttp: true });
  if (url.search !== "") throw new ConfigError("RESOURCE_URL", "must not contain a query string");
  const trimmedPath = url.pathname.replace(/\/+$/, "");
  if (trimmedPath.includes("/.well-known/") || trimmedPath === "/healthz") {
    throw new ConfigError("RESOURCE_URL", "must not collide with the well-known or health paths");
  }
  return {
    url: `${url.origin}${trimmedPath}`,
    path: trimmedPath === "" ? "/" : trimmedPath,
    origin: url.origin,
  };
}

function commaList(value: string | undefined): string[] {
  if (value === undefined) return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

const HOST_ENTRY = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*|\[[0-9a-f:.]+\])(?::\d{1,5})?$/;

function allowedHosts(env: Env, resource: ResourceIdentity): string[] {
  const entries = commaList(raw(env, "ALLOWED_HOSTS")).map((entry) => entry.toLowerCase());
  for (const entry of entries) {
    if (!HOST_ENTRY.test(entry)) throw new ConfigError("ALLOWED_HOSTS", "entries must be hostname or hostname:port");
  }
  // Default: only the public host of the resource URL.
  return entries.length > 0 ? entries : [new URL(resource.origin).host];
}

function allowedOrigins(env: Env): string[] {
  return commaList(raw(env, "ALLOWED_ORIGINS")).map((entry) => {
    const url = parseUrl("ALLOWED_ORIGINS", entry);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname))) {
      throw new ConfigError("ALLOWED_ORIGINS", "entries must use https (http only for localhost)");
    }
    // Exact origins only: a path, query or wildcard would suggest a match rule we do not implement.
    if (url.origin !== entry.replace(/\/$/, "") || entry.includes("*")) {
      throw new ConfigError("ALLOWED_ORIGINS", "entries must be exact origins (scheme://host[:port])");
    }
    return url.origin;
  });
}

function algorithms(env: Env): JwsAlgorithm[] {
  const listed = commaList(raw(env, "AUTH_ALGORITHMS"));
  const values = listed.length > 0 ? listed : [...DEFAULT_ALGORITHMS];
  const schema = z.array(
    z.enum(SUPPORTED_ALGORITHMS, { error: "contains an unsupported algorithm (only asymmetric JWS algorithms are accepted)" }),
  );
  return [...new Set(parseWith("AUTH_ALGORITHMS", schema, values))];
}

/** A subset of CALLER_IDENTITY_PATTERN (src/core/references.ts), same 255 bound. */
const CLIENT_ID = /^[A-Za-z0-9._:@\-/]{1,255}$/;
const clientsSchema = z.record(
  z.string().regex(CLIENT_ID, { error: "client ids must be 1-255 URL-safe characters" }),
  z.strictObject({ application: z.enum(APPLICATIONS, { error: "application must be sinera or dashboard" }) }),
  { error: "must be a JSON object of clientId -> { application }" },
);

function clients(env: Env): Map<string, ClientRegistration> {
  const value = raw(env, "CLIENTS");
  // Absent/empty registry is legal and means every token is denied (fail closed).
  if (value === undefined) return new Map();
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new ConfigError("CLIENTS", "must be valid JSON");
  }
  const record = parseWith("CLIENTS", clientsSchema, parsed);
  return new Map(Object.entries(record).map(([id, entry]) => [id, { application: entry.application }]));
}

function intInRange(env: Env, name: string, fallback: number, min: number, max: number): number {
  const value = raw(env, name);
  if (value === undefined) return fallback;
  if (!/^\d{1,9}$/.test(value)) throw new ConfigError(name, "must be a positive integer");
  const parsed = Number(value);
  if (parsed < min || parsed > max) throw new ConfigError(name, `must be between ${min} and ${max}`);
  return parsed;
}

const SERVICE_TOKEN = /^[\x21-\x7e]{32,4096}$/;

function backend(env: Env, prefix: "SINERA" | "DASHBOARD"): BackendConfig | null {
  const urlName = `${prefix}_BACKEND_URL`;
  const tokenName = `${prefix}_BACKEND_TOKEN`;
  const url = raw(env, urlName);
  const token = raw(env, tokenName);
  if (url === undefined && token === undefined) return null;
  if (url === undefined) throw new ConfigError(urlName, `is required when ${PREFIX}${tokenName} is set`);
  if (token === undefined) throw new ConfigError(tokenName, `is required when ${PREFIX}${urlName} is set`);
  const baseUrl = httpsUrl(urlName, url);
  if (baseUrl.search !== "") throw new ConfigError(urlName, "must not contain a query string");
  // The adapter calls fixed contract paths on this ORIGIN; a path here would be
  // silently meaningless (and the adapter refuses it), so reject it by name.
  if (baseUrl.pathname !== "/") throw new ConfigError(urlName, "must be an origin without a path");
  if (!SERVICE_TOKEN.test(token)) throw new ConfigError(tokenName, "must be 32-4096 printable non-space characters");
  return { baseUrl, serviceToken: token };
}

function appSet(env: Env, name: string): Set<Application> {
  const schema = z.array(z.enum(APPLICATIONS, { error: "entries must be sinera or dashboard" }));
  return new Set(parseWith(name, schema, commaList(raw(env, name))));
}

const LISTEN_HOST = /^(?:[0-9]{1,3}(?:\.[0-9]{1,3}){3}|::|::1|localhost)$/;

export function loadConfig(env: Env): AppConfig {
  const resource = resourceIdentity(required(env, "RESOURCE_URL"));
  const issuerUrl = httpsUrl("AUTH_ISSUER", required(env, "AUTH_ISSUER"));
  if (issuerUrl.search !== "") throw new ConfigError("AUTH_ISSUER", "must not contain a query string");
  // The issuer is compared as an exact string against `iss`; keep the operator's spelling.
  const issuer = required(env, "AUTH_ISSUER");
  // `iss` is forwarded to the backend as the caller's issuer: it must satisfy
  // the one caller-identity grammar, or no verified caller could use a backend tool.
  if (!isCallerIdentity(issuer)) {
    throw new ConfigError("AUTH_ISSUER", `must be at most ${MAX_CALLER_IDENTITY_LENGTH} visible ASCII characters without spaces`);
  }
  const jwksUrl = httpsUrl("AUTH_JWKS_URL", required(env, "AUTH_JWKS_URL"));
  const rpcUrl = httpsUrl("RPC_URL", required(env, "RPC_URL"));

  const backends: Record<Application, BackendConfig | null> = {
    sinera: backend(env, "SINERA"),
    dashboard: backend(env, "DASHBOARD"),
  };
  const preflightEnabledApps = appSet(env, "PREFLIGHT_ENABLED_APPS");
  const executionEnabledApps = appSet(env, "EXECUTION_ENABLED_APPS");
  for (const [name, apps] of [
    ["PREFLIGHT_ENABLED_APPS", preflightEnabledApps],
    ["EXECUTION_ENABLED_APPS", executionEnabledApps],
  ] as const) {
    for (const app of apps) {
      // Enabling a gate without a configured backend can never work; refuse
      // to start rather than let an operator believe the gate is effective.
      if (backends[app] === null) throw new ConfigError(name, `enables ${app} but its backend is not configured`);
    }
  }

  const salt = required(env, "LOG_SUBJECT_SALT");
  if (salt.length < 16) throw new ConfigError("LOG_SUBJECT_SALT", "must be at least 16 characters");

  const listenHost = raw(env, "HOST") ?? "127.0.0.1";
  if (!LISTEN_HOST.test(listenHost)) throw new ConfigError("HOST", "must be an IP literal or localhost");

  return {
    http: {
      resource,
      issuer,
      allowedHosts: allowedHosts(env, resource),
      allowedOrigins: allowedOrigins(env),
      maxBodyBytes: intInRange(env, "MAX_BODY_BYTES", DEFAULT_MAX_BODY_BYTES, 1024, MAX_BODY_BYTES_HARD_CAP),
    },
    auth: {
      issuer,
      audience: resource.url,
      jwksUrl,
      algorithms: algorithms(env),
      clients: clients(env),
      clockToleranceSec: 30,
    },
    rpcUrl,
    backends,
    preflightEnabledApps,
    executionEnabledApps,
    rateLimitPerMinute: intInRange(env, "RATE_LIMIT_PER_MINUTE", 60, 5, 100_000),
    listenHost,
    listenPort: intInRange(env, "PORT", 8080, 1, 65_535),
    logSubjectSalt: salt,
  };
}

/**
 * Redacted, log-safe summary for the startup event. Secrets (tokens, salt)
 * are reported only as presence. The RPC URL is reported only as configured:
 * providers embed API keys in the hostname as well as the path. Backend
 * entries keep their bare origin (config refuses a path, query or userinfo
 * there), which operators need to see which backend a deployment calls.
 */
export function describeConfig(config: AppConfig): Record<string, unknown> {
  const backend = (entry: BackendConfig | null) =>
    entry === null ? { configured: false } : { configured: true, origin: entry.baseUrl.origin, serviceToken: "[REDACTED]" };
  return {
    resource: config.http.resource.url,
    issuer: config.auth.issuer,
    jwksOrigin: config.auth.jwksUrl.origin,
    algorithms: [...config.auth.algorithms],
    registeredClients: config.auth.clients.size,
    allowedHosts: [...config.http.allowedHosts],
    allowedOrigins: [...config.http.allowedOrigins],
    maxBodyBytes: config.http.maxBodyBytes,
    // ATP_MCP_RPC_URL is required (loadConfig refuses to start without it); never its host or path.
    rpcConfigured: true,
    backends: { sinera: backend(config.backends.sinera), dashboard: backend(config.backends.dashboard) },
    preflightEnabledApps: [...config.preflightEnabledApps],
    executionEnabledApps: [...config.executionEnabledApps],
    rateLimitPerMinute: config.rateLimitPerMinute,
    listen: `${config.listenHost}:${config.listenPort}`,
    logSubjectSalt: "[REDACTED]",
  };
}
