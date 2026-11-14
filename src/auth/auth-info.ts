/**
 * Hand-off of the verified caller through the SDK's `authInfo` pass-through.
 *
 * `AuthInfo.token` is a mandatory string in the SDK type, but nothing past
 * this layer needs the raw bearer (it is never forwarded downstream), so a
 * constant placeholder is passed instead. `extra` carries only an opaque
 * handle; the caller is recovered from a per-app WeakMap, so an object
 * injected anywhere else is never accepted as an authenticated caller.
 */
import type { AuthInfo } from "@modelcontextprotocol/server";
import type { AuthenticatedCaller } from "../core/types.ts";

export const REDACTED_TOKEN = "redacted";
const CALLER_KEY = "atpCaller";

export interface HandoffContext {
  readonly caller: AuthenticatedCaller;
  readonly correlationId: string;
}

export interface CallerHandoff {
  toAuthInfo(context: HandoffContext, resource: string, resourceMetadataUrl: string): AuthInfo;
  /** Returns the issued context, or undefined when the AuthInfo was not produced by this hand-off. */
  fromAuthInfo(authInfo: AuthInfo | undefined): HandoffContext | undefined;
}

export function createCallerHandoff(): CallerHandoff {
  // Opaque handle -> caller. The handle carries no data itself; only this
  // map can turn it back into a caller.
  const issued = new WeakMap<object, HandoffContext>();
  return {
    toAuthInfo(context, resource, resourceMetadataUrl) {
      const { caller } = context;
      const handle = Object.freeze({});
      issued.set(handle, context);
      return {
        token: REDACTED_TOKEN,
        clientId: caller.clientId,
        scopes: [...caller.scopes],
        expiresAt: caller.expiresAt,
        resource: new URL(resource),
        resourceMetadataUrl,
        extra: { [CALLER_KEY]: handle },
      };
    },
    fromAuthInfo(authInfo) {
      const candidate = authInfo?.extra?.[CALLER_KEY];
      return typeof candidate === "object" && candidate !== null ? issued.get(candidate) : undefined;
    },
  };
}
