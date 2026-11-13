/**
 * OAuth 2.1 resource-server access-token validation (MCP 2026-07-28
 * authorization; RFC 9068 JWT access tokens; RFC 8707 audience binding).
 *
 * Every failure becomes an AtpError with a stable reason code. No token
 * content, claim value or library message is ever placed in the error, so a
 * caller cannot use error text as an oracle and logs cannot leak claims.
 */
import { createRemoteJWKSet, errors as joseErrors, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from "jose";
import { AtpError } from "../core/errors.ts";
import { CALLER_IDENTITY_PATTERN, isCallerIdentity } from "../core/references.ts";
import type { AuthenticatedCaller } from "../core/types.ts";
import type { ClientRegistration, JwsAlgorithm } from "../config.ts";

export interface TokenVerifier {
  verify(token: string): Promise<AuthenticatedCaller>;
}

export interface JwtTokenVerifierOptions {
  readonly issuer: string;
  /** Canonical resource URL of this server. */
  readonly audience: string;
  /** Fixed operator-configured JWKS URL. Never derived from a token (`jku`/`x5u` are ignored). */
  readonly jwksUrl?: URL;
  /** Injectable key resolver (tests). Exactly one of `jwksUrl` / `jwks` must be given. */
  readonly jwks?: JWTVerifyGetKey;
  readonly algorithms: readonly JwsAlgorithm[];
  readonly clients: ReadonlyMap<string, ClientRegistration>;
  readonly clockToleranceSec: number;
  /** Upper bound on `exp - now`; a token valid for longer is refused as implausible. Default 24h. */
  readonly maxLifetimeSec?: number;
  readonly now?: () => Date;
  /** JWKS fetch bounds (remote resolver only). */
  readonly jwksTimeoutMs?: number;
  readonly jwksCooldownMs?: number;
}

/** Compact JWS only (three base64url segments); also bounds parser work. */
const COMPACT_JWS = /^[A-Za-z0-9_-]{2,4096}\.[A-Za-z0-9_-]{2,8192}\.[A-Za-z0-9_-]{2,1024}$/;
export const MAX_TOKEN_LENGTH = 12_000;
/** Issuer, subject and client id share one grammar with the backend adapter's caller pre-flight. */
export { CALLER_IDENTITY_PATTERN };
const MAX_SCOPES = 64;
const SCOPE_TOKEN = /^[\x21\x23-\x5b\x5d-\x7e]{1,128}$/;
/** RFC 9068 `at+jwt`, or the generic/absent typ many authorization servers emit. Anything else (e.g. ID tokens, logout tokens) is not an access token for us. */
const ACCEPTED_TYP = new Set(["at+jwt", "application/at+jwt", "jwt"]);

function unauthenticated(code: string, cause?: unknown): AtpError {
  return new AtpError("UNAUTHENTICATED", code, cause === undefined ? {} : { cause });
}

function forbidden(code: string): AtpError {
  return new AtpError("FORBIDDEN", code);
}

function mapJoseError(error: unknown): AtpError {
  if (error instanceof AtpError) return error;
  if (error instanceof joseErrors.JWTExpired) return unauthenticated("TOKEN_EXPIRED");
  if (error instanceof joseErrors.JWTClaimValidationFailed) {
    switch (error.claim) {
      case "iss":
        return unauthenticated("TOKEN_ISSUER_INVALID");
      case "aud":
        return unauthenticated("TOKEN_AUDIENCE_INVALID");
      case "nbf":
        return unauthenticated("TOKEN_NOT_YET_VALID");
      case "exp":
        return unauthenticated("TOKEN_EXPIRY_INVALID");
      case "iat":
        return unauthenticated("TOKEN_ISSUED_AT_INVALID");
      case "typ":
        return unauthenticated("TOKEN_TYPE_INVALID");
      case "sub":
        return unauthenticated("TOKEN_SUBJECT_INVALID");
      default:
        return unauthenticated("TOKEN_CLAIMS_INVALID");
    }
  }
  if (error instanceof joseErrors.JOSEAlgNotAllowed || error instanceof joseErrors.JOSENotSupported) {
    return unauthenticated("TOKEN_ALGORITHM_REJECTED");
  }
  if (error instanceof joseErrors.JWSSignatureVerificationFailed) return unauthenticated("TOKEN_SIGNATURE_INVALID");
  if (error instanceof joseErrors.JWKSNoMatchingKey || error instanceof joseErrors.JWKSMultipleMatchingKeys) {
    return unauthenticated("TOKEN_KEY_UNKNOWN");
  }
  // Key-set unavailability is an outage, not a bad token: answering 401 would
  // send well-behaved clients into re-authorization loops. Still fail closed.
  if (error instanceof joseErrors.JWKSTimeout || error instanceof joseErrors.JWKSInvalid) {
    return new AtpError("DEPENDENCY_UNAVAILABLE", "AUTH_KEYS_UNAVAILABLE", { cause: error });
  }
  if (error instanceof joseErrors.JWSInvalid || error instanceof joseErrors.JWTInvalid) return unauthenticated("TOKEN_MALFORMED");
  if (error instanceof joseErrors.JOSEError) return unauthenticated("TOKEN_INVALID");
  // Unknown throwable (e.g. network failure fetching the JWKS): outage, fail closed.
  return new AtpError("DEPENDENCY_UNAVAILABLE", "AUTH_KEYS_UNAVAILABLE", { cause: error });
}

function parseScopes(payload: JWTPayload): Set<string> {
  const { scope, scp } = payload;
  if (scope !== undefined && scp !== undefined) throw unauthenticated("TOKEN_SCOPE_AMBIGUOUS");
  let items: string[];
  if (scope === undefined && scp === undefined) {
    items = [];
  } else if (typeof scope === "string") {
    items = scope.split(" ").filter((item) => item !== "");
  } else if (Array.isArray(scp) && scp.every((item): item is string => typeof item === "string")) {
    items = scp;
  } else {
    throw unauthenticated("TOKEN_SCOPE_MALFORMED");
  }
  if (items.length > MAX_SCOPES || !items.every((item) => SCOPE_TOKEN.test(item))) throw unauthenticated("TOKEN_SCOPE_MALFORMED");
  return new Set(items);
}

function clientIdOf(payload: JWTPayload): string {
  const { client_id: clientId, azp } = payload;
  if (clientId !== undefined && typeof clientId !== "string") throw unauthenticated("TOKEN_CLIENT_MALFORMED");
  if (azp !== undefined && typeof azp !== "string") throw unauthenticated("TOKEN_CLIENT_MALFORMED");
  // Two different client identities in one token is ambiguous: deny rather than pick one.
  if (clientId !== undefined && azp !== undefined && clientId !== azp) throw unauthenticated("TOKEN_CLIENT_AMBIGUOUS");
  const value = clientId ?? azp;
  if (value === undefined) throw unauthenticated("TOKEN_CLIENT_MISSING");
  if (!isCallerIdentity(value)) throw unauthenticated("TOKEN_CLIENT_MALFORMED");
  return value;
}

export function createJwtTokenVerifier(options: JwtTokenVerifierOptions): TokenVerifier {
  if ((options.jwks === undefined) === (options.jwksUrl === undefined)) {
    throw new Error("createJwtTokenVerifier: exactly one of jwksUrl or jwks is required");
  }
  if (options.algorithms.length === 0) throw new Error("createJwtTokenVerifier: at least one algorithm is required");
  if (!isCallerIdentity(options.issuer)) throw new Error("createJwtTokenVerifier: issuer is outside the caller-identity grammar");
  let keys: JWTVerifyGetKey;
  if (options.jwks !== undefined) {
    keys = options.jwks;
  } else if (options.jwksUrl !== undefined && options.jwksUrl.protocol === "https:") {
    // Fixed URL, bounded fetch, cooldown so a flood of unknown `kid`s cannot
    // turn into a flood of JWKS fetches. jose never follows `jku`/`x5u`.
    keys = createRemoteJWKSet(options.jwksUrl, {
      timeoutDuration: options.jwksTimeoutMs ?? 3_000,
      cooldownDuration: options.jwksCooldownMs ?? 30_000,
      cacheMaxAge: 10 * 60_000,
    });
  } else {
    throw new Error("createJwtTokenVerifier: jwksUrl must use https");
  }
  const now = options.now ?? (() => new Date());
  const maxLifetimeSec = options.maxLifetimeSec ?? 86_400;
  const tolerance = options.clockToleranceSec;
  // Accept the canonical resource and its single-trailing-slash spelling only;
  // both denote the same RFC 8707 resource. Anything else is another audience.
  const audiences = [options.audience, `${options.audience}/`];

  return {
    async verify(token: string): Promise<AuthenticatedCaller> {
      if (token.length > MAX_TOKEN_LENGTH || !COMPACT_JWS.test(token)) throw unauthenticated("TOKEN_MALFORMED");
      const currentDate = now();
      let payload: JWTPayload;
      let typ: string | undefined;
      try {
        const result = await jwtVerify(token, keys, {
          issuer: options.issuer,
          audience: audiences,
          algorithms: [...options.algorithms],
          clockTolerance: tolerance,
          currentDate,
          requiredClaims: ["exp", "sub"],
        });
        payload = result.payload;
        typ = result.protectedHeader.typ;
      } catch (error) {
        throw mapJoseError(error);
      }
      if (typ !== undefined && !ACCEPTED_TYP.has(typ.toLowerCase())) throw unauthenticated("TOKEN_TYPE_INVALID");

      const nowSec = Math.floor(currentDate.getTime() / 1000);
      const { exp, iat, sub, iss } = payload;
      if (typeof exp !== "number" || !Number.isSafeInteger(exp)) throw unauthenticated("TOKEN_EXPIRY_INVALID");
      if (exp - nowSec > maxLifetimeSec) throw unauthenticated("TOKEN_LIFETIME_EXCESSIVE");
      if (iat !== undefined && (typeof iat !== "number" || iat > nowSec + tolerance)) throw unauthenticated("TOKEN_ISSUED_AT_INVALID");
      // One caller-identity grammar (src/core/references.ts): a subject the
      // backend adapter could not assert is denied here, before any tool runs.
      if (!isCallerIdentity(sub)) throw unauthenticated("TOKEN_SUBJECT_INVALID");
      if (iss !== options.issuer || !isCallerIdentity(iss)) throw unauthenticated("TOKEN_ISSUER_INVALID");

      const clientId = clientIdOf(payload);
      const scopes = parseScopes(payload);
      // The application is chosen ONLY from the server-side registry. A valid
      // token from an unregistered client is authentic but not authorized here.
      const registration = options.clients.get(clientId);
      if (registration === undefined) throw forbidden("CLIENT_NOT_REGISTERED");

      return Object.freeze({
        issuer: iss,
        subject: sub,
        clientId,
        application: registration.application,
        scopes,
        expiresAt: exp,
      });
    },
  };
}
