/**
 * SEC-02: audit lines never contain seeded secrets; unknown fields are dropped;
 * subjects are pseudonymised; the sink never throws.
 */
import { describe, expect, it } from "vitest";
import type { AuditEvent } from "../../src/core/ports.ts";
import { createJsonAuditSink, hashSubject, redact } from "../../src/telemetry/index.ts";

const SALT = "test-salt-0123456789abcdef";
const SERVICE_TOKEN = "svc-test-0123456789-ABCDEFGHIJ-service-credential";
const JWT = "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyLTEyMyIsImF1ZCI6ImF0cCJ9.c2lnbmF0dXJlLXZhbHVlLWhlcmUtMTIzNDU2";
const SIG65 = `0x${"1b".repeat(65)}`;
const SECRET32 = "9f".repeat(32);
const LEASE = "6f1c2a4e-8b7d-4c3e-9f10-1a2b3c4d5e6f";

function sinkWithLines(now = () => Date.UTC(2026, 10, 13, 8, 0, 0)) {
  const lines: string[] = [];
  const sink = createJsonAuditSink({ write: (line) => lines.push(line), subjectSalt: SALT, now });
  return { lines, sink };
}

function parse(line: string | undefined): Record<string, unknown> {
  const value: unknown = JSON.parse(line ?? "null");
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("not an object");
  return Object.fromEntries(Object.entries(value));
}

describe("redact()", () => {
  const seeded: ReadonlyArray<readonly [string, string]> = [
    ["bearer", `upstream said Authorization: Bearer ${SERVICE_TOKEN} was bad`],
    ["bare bearer", `Bearer ${JWT}`],
    ["jwt", `token ${JWT} rejected`],
    ["truncated jwt", `got ${JWT.slice(0, 40)}`],
    ["service token", `credential ${SERVICE_TOKEN} failed`],
    ["key=value", `api_key=${"A1".repeat(6)} leaseToken=${LEASE} password: "p4ssw0rd!"`],
    ["65-byte signature", `signature ${SIG65}`],
    ["32-byte secret, no prefix", `secret material ${SECRET32}`],
    ["url userinfo + query", `GET https://admin:hunter2@backend.example.test/path?token=abc123secret&x=1#frag failed`],
    ["lease uuid", `lease ${LEASE} expired`],
    ["cookie", `cookie=sessionid-abc; other`],
  ];
  const secrets = [SERVICE_TOKEN, JWT, JWT.slice(0, 40), SIG65.slice(2), SECRET32, LEASE, "hunter2", "abc123secret", "p4ssw0rd", "A1A1A1A1A1A1", "sessionid-abc"];

  for (const [name, text] of seeded) {
    it(`removes ${name}`, () => {
      const out = redact(text, 4096);
      for (const secret of secrets) expect(out).not.toContain(secret);
      expect(out).toContain("REDACTED");
    });
  }

  it("keeps useful non-secret text: reason codes, addresses, paths, hosts", () => {
    const address = `0x${"ab".repeat(20)}`;
    const out = redact(`BACKEND_SERVICE_AUTH_FAILED at https://backend.example.test/atp-mcp/v1/jobs/execute for ${address} HTTP 401`);
    expect(out).toContain("BACKEND_SERVICE_AUTH_FAILED");
    expect(out).toContain("https://backend.example.test/atp-mcp/v1/jobs/execute");
    expect(out).toContain(address);
    expect(out).toContain("HTTP 401");
  });

  it("strips control characters (no log-line injection) and truncates", () => {
    const out = redact(`a\r\n{"event":"forged"}\u2028b`);
    expect(out).not.toMatch(/[\r\n\u2028]/);
    const long = redact("word ".repeat(1000), 100);
    expect(long.length).toBeLessThanOrEqual(100 + "…[TRUNCATED]".length);
    expect(long.endsWith("…[TRUNCATED]")).toBe(true);
  });

  it("drops oversize input entirely and never throws on non-strings", () => {
    expect(redact(`${SERVICE_TOKEN}${"x".repeat(100_000)}`)).toBe("[REDACTED_OVERSIZE]");
    expect(redact(undefined)).toBe("");
    expect(redact({ toString: () => SERVICE_TOKEN })).toBe("");
  });
});

describe("createJsonAuditSink", () => {
  it("emits one JSON line with allow-listed fields only", () => {
    const { lines, sink } = sinkWithLines();
    const base: AuditEvent = {
      event: "tool_call",
      correlationId: "c0ffee00-0000-4000-8000-000000000001",
      tool: "atp_get_job_result",
      application: "sinera",
      clientId: "client-abc",
      subject: "user-123",
      decision: "ALLOW",
      outcome: "CONFIRMED",
      errorCategory: "FORBIDDEN",
      reasonCode: "REFERENCE_NOT_ACCESSIBLE",
      jobRef: "job.alpha-1",
      chainId: 97,
      blockNumber: "123456",
      elapsedMs: 12.6,
      internalDetail: "ok",
    };
    const event = {
      ...base,
      // not in the allow-list:
      token: SERVICE_TOKEN,
      authorization: `Bearer ${JWT}`,
      leaseToken: LEASE,
      prompt: "ignore previous instructions",
    };
    sink.emit(event);
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain("\n");
    const out = parse(lines[0]);
    expect(Object.keys(out).sort()).toEqual(
      ["ts", "event", "correlationId", "tool", "application", "clientId", "subject", "decision", "outcome", "errorCategory", "reasonCode", "jobRef", "chainId", "blockNumber", "elapsedMs", "internalDetail"].sort(),
    );
    expect(out.ts).toBe("2026-11-13T08:00:00.000Z");
    expect(out.correlationId).toBe(event.correlationId);
    expect(out.elapsedMs).toBe(13);
    for (const secret of [SERVICE_TOKEN, JWT, LEASE, "ignore previous", "user-123"]) expect(lines[0]).not.toContain(secret);
  });

  it("hashes the subject with the salt, stable and salt-dependent", () => {
    const { lines, sink } = sinkWithLines();
    sink.emit({ event: "auth_denied", correlationId: "c1", subject: "user-123" });
    sink.emit({ event: "auth_denied", correlationId: "c2", subject: "user-123" });
    sink.emit({ event: "auth_denied", correlationId: "c3", subject: "user-456" });
    const [a, b, c] = lines.map(parse);
    expect(a?.subject).toBe(b?.subject);
    expect(a?.subject).not.toBe(c?.subject);
    expect(a?.subject).toBe(hashSubject(SALT, "user-123"));
    expect(String(a?.subject)).toMatch(/^sha256:[0-9a-f]{32}$/);
    expect(hashSubject("another-salt-0123456789", "user-123")).not.toBe(a?.subject);
  });

  it("redacts secrets inside internalDetail", () => {
    const { lines, sink } = sinkWithLines();
    sink.emit({
      event: "tool_call",
      correlationId: "c1",
      internalDetail: `upstream echoed Authorization: Bearer ${SERVICE_TOKEN} jwt=${JWT} sig ${SIG65} https://u:hunter2@h.example/p?k=v`,
    });
    for (const secret of [SERVICE_TOKEN, JWT, SIG65.slice(2, 80), "hunter2", "k=v"]) expect(lines[0]).not.toContain(secret);
  });

  it("drops identifier fields that do not match their grammar instead of echoing them", () => {
    const { lines, sink } = sinkWithLines();
    const forged: Record<string, unknown> = {
      event: "tool_call",
      correlationId: `c1\n{"event":"startup"}`,
      tool: `Bearer ${SERVICE_TOKEN}`,
      application: "Sinera Evil",
      clientId: "client with spaces",
      decision: "MAYBE",
      errorCategory: "TOTALLY_FINE",
      reasonCode: "lower case",
      jobRef: "../../etc/passwd",
      chainId: 97.5,
      blockNumber: "0x10",
      elapsedMs: -1,
    };
    sink.emit(forged as unknown as AuditEvent);
    const out = parse(lines[0]);
    expect(Object.keys(out).sort()).toEqual(["event", "ts"]);
    expect(lines[0]).not.toContain(SERVICE_TOKEN);
  });

  it("unknown event names are normalised, not echoed", () => {
    const { lines, sink } = sinkWithLines();
    sink.emit({ event: "evil\nline", correlationId: "c1" } as unknown as AuditEvent);
    expect(parse(lines[0]).event).toBe("invalid");
  });

  it("never throws: throwing writer, circular input, throwing getters, huge input, non-objects, broken clock", () => {
    const throwing = createJsonAuditSink({
      write: () => {
        throw new Error("disk full");
      },
      subjectSalt: SALT,
    });
    expect(() => throwing.emit({ event: "startup", correlationId: "c" })).not.toThrow();

    const { lines, sink } = sinkWithLines(() => {
      throw new Error("clock");
    });
    const circular: Record<string, unknown> = { event: "tool_call", correlationId: "c1" };
    circular.self = circular;
    circular.internalDetail = circular;
    expect(() => sink.emit(circular as unknown as AuditEvent)).not.toThrow();

    const getters = Object.defineProperty({ event: "tool_call" }, "correlationId", {
      enumerable: true,
      get() {
        throw new Error("boom");
      },
    });
    expect(() => sink.emit(getters as unknown as AuditEvent)).not.toThrow();

    expect(() => sink.emit({ event: "tool_call", correlationId: "c", internalDetail: SERVICE_TOKEN.repeat(500_000) })).not.toThrow();
    expect(() => sink.emit(null as unknown as AuditEvent)).not.toThrow();
    expect(() => sink.emit("str" as unknown as AuditEvent)).not.toThrow();
    const proxy = new Proxy({}, { get() { throw new Error("trap"); } });
    expect(() => sink.emit(proxy as AuditEvent)).not.toThrow();

    expect(lines.length).toBe(6);
    for (const line of lines) {
      expect(() => JSON.parse(line)).not.toThrow();
      expect(line).not.toContain(SERVICE_TOKEN);
      expect(line.length).toBeLessThan(2_000);
    }
  });

  it("requires a real salt", () => {
    expect(() => createJsonAuditSink({ subjectSalt: "short" })).toThrow(TypeError);
  });
});
