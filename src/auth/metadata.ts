/**
 * RFC 9728 OAuth Protected Resource Metadata.
 *
 * Built directly instead of with the SDK's `oauthMetadataResponse` /
 * `buildOAuthProtectedResourceMetadata`: those require the full RFC 8414
 * authorization-server document (which this resource server does not own
 * and must not proxy), add `Access-Control-Allow-Origin: *`, and cannot
 * advertise `bearer_methods_supported`. The well-known path is computed with
 * the SDK's `getOAuthProtectedResourceMetadataUrl` so both sides agree.
 */
import { SCOPES } from "../core/types.ts";
import type { ResourceIdentity } from "../config.ts";
import { resourceMetadataUrl } from "./bearer.ts";

export const WELL_KNOWN_PROTECTED_RESOURCE = "/.well-known/oauth-protected-resource";

export interface ProtectedResourceMetadata {
  readonly resource: string;
  readonly authorization_servers: readonly string[];
  readonly scopes_supported: readonly string[];
  readonly bearer_methods_supported: readonly ["header"];
  readonly resource_name: string;
}

export function buildProtectedResourceMetadata(resource: ResourceIdentity, issuer: string): ProtectedResourceMetadata {
  return Object.freeze({
    resource: resource.url,
    authorization_servers: Object.freeze([issuer]),
    scopes_supported: Object.freeze([SCOPES.read, SCOPES.preflight, SCOPES.execute]),
    bearer_methods_supported: Object.freeze(["header"] as const),
    resource_name: "ATP MCP Server",
  });
}

/** Paths that serve the metadata document: the path-suffixed RFC 9728 form and the bare root form. */
export function protectedResourceMetadataPaths(resource: ResourceIdentity): ReadonlySet<string> {
  return new Set([new URL(resourceMetadataUrl(resource)).pathname, WELL_KNOWN_PROTECTED_RESOURCE]);
}
