/**
 * JSON-lines audit sink. Emits one line per AuditEvent containing only the
 * allow-listed fields of the AuditEvent contract (src/core/ports.ts); any
 * other property present at runtime is dropped. Every string is redacted and
 * bounded, enumerated fields must match their vocabulary or are dropped, and
 * `subject` is replaced by a salted SHA-256 prefix. emit() never throws.
 */
import { createHash } from "node:crypto";
import { ERROR_CATEGORIES, REASON_CODE_PATTERN } from "../core/errors.ts";
import type { AuditEvent, AuditSink } from "../core/ports.ts";
import { CORRELATION_ID_PATTERN, JOB_REF_PATTERN } from "../core/references.ts";
import { redact } from "./redact.ts";

export interface JsonAuditSinkOptions {
  /** Receives one JSON document per call, without a trailing newline. Default: process.stdout + "\n". */
  readonly write?: (line: string) => void;
  /** Deployment secret used to pseudonymise subjects. At least 16 characters. */
  readonly subjectSalt: string;
  /** Milliseconds since epoch. */
  readonly now?: () => number;
}

const EVENTS = ["tool_call", "auth_denied", "http_rejected", "startup"] as const;
const DECISIONS = ["ALLOW", "DENY"] as const;
const DETAIL_MAX = 512;

/**
 * Identifier fields are not free text: they must match a strict grammar or
 * they are dropped (not redacted — redaction would mangle UUID correlation ids).
 */
const IDENTIFIER_FIELDS: ReadonlyArray<readonly [string, RegExp]> = [
  ["correlationId", CORRELATION_ID_PATTERN],
  ["tool", /^[a-z][a-z0-9_.-]{0,63}$/],
  ["application", /^[a-z][a-z0-9_-]{0,31}$/],
  ["clientId", /^[\x21-\x7e]{1,256}$/],
  ["outcome", /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/],
  ["jobRef", JOB_REF_PATTERN],
];

type Line = Record<string, string | number>;

function oneOf<T extends string>(values: readonly T[], value: unknown): T | undefined {
  return values.find((v) => v === value);
}

function read(event: object, key: string): unknown {
  try {
    return Reflect.get(event, key);
  } catch {
    return undefined;
  }
}

export function hashSubject(salt: string, subject: string): string {
  return `sha256:${createHash("sha256").update(salt, "utf8").update("\u0000").update(subject, "utf8").digest("hex").slice(0, 32)}`;
}

export function createJsonAuditSink(options: JsonAuditSinkOptions): AuditSink {
  const saltOption: unknown = options.subjectSalt;
  if (typeof saltOption !== "string" || saltOption.length < 16) {
    throw new TypeError("subjectSalt must be a string of at least 16 characters");
  }
  const salt: string = saltOption;
  const write = options.write ?? ((line: string): void => void process.stdout.write(`${line}\n`));
  const now = options.now ?? Date.now;

  function timestamp(): string {
    try {
      const value = now();
      if (Number.isFinite(value)) return new Date(value).toISOString();
    } catch {
      // fall through
    }
    return new Date(0).toISOString();
  }

  function build(event: unknown): Line {
    const line: Line = { ts: timestamp() };
    if (typeof event !== "object" || event === null) {
      line.event = "invalid";
      return line;
    }
    line.event = oneOf(EVENTS, read(event, "event")) ?? "invalid";

    for (const [key, pattern] of IDENTIFIER_FIELDS) {
      const value = read(event, key);
      if (typeof value === "string" && pattern.test(value)) line[key] = value;
    }

    const subject = read(event, "subject");
    if (typeof subject === "string" && subject.length > 0 && subject.length <= 4096) {
      line.subject = hashSubject(salt, subject);
    }

    const decision = oneOf(DECISIONS, read(event, "decision"));
    if (decision !== undefined) line.decision = decision;
    const category = oneOf(ERROR_CATEGORIES, read(event, "errorCategory"));
    if (category !== undefined) line.errorCategory = category;
    const reasonCode = read(event, "reasonCode");
    if (typeof reasonCode === "string" && REASON_CODE_PATTERN.test(reasonCode)) line.reasonCode = reasonCode;

    const chainId = read(event, "chainId");
    if (typeof chainId === "number" && Number.isSafeInteger(chainId) && chainId > 0) line.chainId = chainId;
    const blockNumber = read(event, "blockNumber");
    if (typeof blockNumber === "string" && /^\d{1,78}$/.test(blockNumber)) line.blockNumber = blockNumber;
    const elapsedMs = read(event, "elapsedMs");
    if (typeof elapsedMs === "number" && Number.isFinite(elapsedMs) && elapsedMs >= 0) line.elapsedMs = Math.round(elapsedMs);

    const detail = read(event, "internalDetail");
    if (typeof detail === "string" && detail.length > 0) line.internalDetail = redact(detail, DETAIL_MAX);
    return line;
  }

  return Object.freeze({
    emit(event: AuditEvent): void {
      try {
        write(JSON.stringify(build(event)));
      } catch {
        try {
          write(JSON.stringify({ ts: timestamp(), event: "audit_sink_error" }));
        } catch {
          // The sink must never throw; a failing writer loses the line.
        }
      }
    },
  });
}
