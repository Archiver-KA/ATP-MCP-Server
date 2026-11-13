/**
 * RFC 6750 bearer extraction and RFC 9728 challenges for this resource server.
 *
 * Implemented directly rather than through the SDK's `requireBearerAuth`:
 * that helper keeps only the first comma-separated Authorization value (a
 * second header is silently ignored) and copies verifier messages into the
 * challenge. Here a duplicated header is a hard deny and challenges carry
 * stable reason codes only. The quoting rule matches the SDK formatter.
 */
import { getOAuthProtectedResourceMetadataUrl } from "@modelcontextprotocol/server";
import type { ResourceIdentity } from "../config.ts";
import { MAX_TOKEN_LENGTH } from "./jwt-verifier.ts";

export type BearerExtraction =
  | { readonly kind: "absent" }
  | { readonly kind: "invalid"; readonly reasonCode: string }
  | { readonly kind: "present"; readonly token: string };

/** Query/form parameter names that would carry a token (RFC 6750 §2.3). Never accepted. */
const TOKEN_QUERY_PARAMS = ["access_token", "token", "bearer"];

export function extractBearer(request: Request): BearerExtraction {
  const url = new URL(request.url);
  // URI-carried tokens leak into logs, history and Referer: refuse outright
  // (even alongside a header) instead of ignoring them.
  if (TOKEN_QUERY_PARAMS.some((name) => url.searchParams.has(name))) {
    return { kind: "invalid", reasonCode: "TOKEN_IN_QUERY" };
  }
  const header = request.headers.get("authorization");
  if (header === null) return { kind: "absent" };
  // Fetch `Headers` joins repeated fields with ", "; a legitimate single
  // bearer (base64url JWS) never contains a comma or whitespace.
  if (header.includes(",")) return { kind: "invalid", reasonCode: "AUTHORIZATION_HEADER_MULTIPLE" };
  const match = /^Bearer ([A-Za-z0-9\-._~+/]+=*)$/i.exec(header);
  if (match === null) {
    return /^Bearer(?:\s|$)/i.test(header)
      ? { kind: "invalid", reasonCode: "AUTHORIZATION_HEADER_MALFORMED" }
      : { kind: "invalid", reasonCode: "AUTHORIZATION_SCHEME_UNSUPPORTED" };
  }
  const token = match[1];
  if (token === undefined || token.length > MAX_TOKEN_LENGTH) return { kind: "invalid", reasonCode: "AUTHORIZATION_HEADER_MALFORMED" };
  return { kind: "present", token };
}

function quoted(value: string): string {
  return `"${value.replaceAll(/[\\"]/g, String.raw`\$&`).replaceAll(/[^ -~]/g, " ")}"`;
}

export function resourceMetadataUrl(resource: ResourceIdentity): string {
  return getOAuthProtectedResourceMetadataUrl(new URL(resource.url));
}

export type ChallengeKind =
  /** No credentials presented: no error code (RFC 6750 §3.1). */
  | { readonly kind: "missing" }
  | { readonly kind: "invalid_token"; readonly reasonCode: string }
  | { readonly kind: "insufficient_scope"; readonly scope: string; readonly reasonCode: string }
  /** Authentic token whose client is not authorized for this resource. */
  | { readonly kind: "forbidden" };

export function wwwAuthenticate(resource: ResourceIdentity, challenge: ChallengeKind): string {
  const parts: string[] = [];
  if (challenge.kind === "invalid_token" || challenge.kind === "insufficient_scope") {
    parts.push(`error=${quoted(challenge.kind)}`, `error_description=${quoted(challenge.reasonCode)}`);
  }
  if (challenge.kind === "insufficient_scope") parts.push(`scope=${quoted(challenge.scope)}`);
  parts.push(`resource_metadata=${quoted(resourceMetadataUrl(resource))}`);
  return `Bearer ${parts.join(", ")}`;
}
