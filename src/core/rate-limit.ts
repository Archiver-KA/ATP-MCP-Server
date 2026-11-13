/**
 * One rate-limit charge model for the whole server (bounded work, never an
 * authority):
 *
 *  - the HTTP transport charges TRANSPORT_REQUEST_COST for every
 *    authenticated MCP request, under rateLimitKey(caller);
 *  - the tool pipeline charges only additionalToolCost(policy.rateCost) for a
 *    tools/call, under the SAME key, and skips the limiter when that is 0.
 *
 * So a tools/call costs exactly `rateCost` in total, every other MCP request
 * costs 1, and no request is charged twice under inconsistent keys.
 */
import { createHash } from "node:crypto";
import type { AuthenticatedCaller } from "./types.ts";

export const TRANSPORT_REQUEST_COST = 1;

/**
 * Bucket key of a verified caller. Derived only from verified token fields
 * (issuer, subject, client id), never from request data. JSON-encoded before
 * hashing (issuer/subject may contain any delimiter) and hashed so the key has
 * a fixed, short length whatever the claim lengths and so raw subjects are not
 * held in limiter memory.
 */
export function rateLimitKey(caller: Pick<AuthenticatedCaller, "issuer" | "subject" | "clientId">): string {
  const material = JSON.stringify(["atp-mcp-rate-limit-v1", caller.issuer, caller.subject, caller.clientId]);
  return `rl1:${createHash("sha256").update(material, "utf8").digest("hex")}`;
}

/** What the tool pipeline still has to charge after the transport's flat cost (never negative). */
export function additionalToolCost(rateCost: number): number {
  if (!Number.isInteger(rateCost) || rateCost < TRANSPORT_REQUEST_COST) {
    // A malformed policy row must not become free work: charge a value the limiter rejects.
    return Number.NaN;
  }
  return rateCost - TRANSPORT_REQUEST_COST;
}
