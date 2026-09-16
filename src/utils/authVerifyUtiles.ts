import jwt from 'jsonwebtoken';
import jwksRsa from 'jwks-rsa';
import type { Request } from 'express';
import { UUID_RE } from './errorsUtiles';
import { getOidcEndpoints } from './oidcDiscoveryUtiles';

const baseUrl = (process.env.AUTHENTIK_URL || '').replace(/\/$/, '');
const slug = process.env.AUTHENTIK_APP_SLUG || 'authentik-user';
const mechanicSlug = process.env.AUTHENTIK_MECHANIC_FREELAND_APP_SLUG || '';

// One jwks-rsa client per resolved URI, kept because each holds its own key
// cache and rate limiter — rebuilding one per request would defeat both.
const jwksClients = new Map<string, jwksRsa.JwksClient>();

function jwksClientFor(jwksUri: string): jwksRsa.JwksClient {
  const existing = jwksClients.get(jwksUri);
  if (existing) return existing;

  const client = jwksRsa({ jwksUri, cache: true, rateLimit: true });
  jwksClients.set(jwksUri, client);
  return client;
}

/** An Authentik application whose tokens this service accepts. */
interface AuthentikApp {
  slug: string;
  clientId: string;
}

function issuerFor(appSlug: string): string {
  return `${baseUrl}/application/o/${appSlug}/`;
}

function primaryApp(): AuthentikApp {
  return { slug, clientId: process.env.AUTHENTIK_CLIENT_ID || '' };
}

/**
 * The customer-side applications a token may legitimately come from.
 *
 * A customer no longer arrives through one client only: the web flow this
 * service drives itself uses AUTHENTIK_CLIENT_ID, while the mobile app runs its
 * own Authentik flow against its own public client and hands the result to
 * POST /api/user/auth/session. Each client stamps its own `aud`, and with
 * Authentik's per-provider issuer mode each application stamps its own `iss` —
 * so a token minted for one is rejected outright against the other's
 * expectations, which is what "jwt audience invalid" on that endpoint was.
 *
 * AUTHENTIK_CUSTOMER_APPS lists the extra ones as comma-separated
 * `slug:client_id` pairs. It is empty by default, so a deployment with a single
 * client verifies exactly as before.
 */
function customerApps(): AuthentikApp[] {
  const extra = (process.env.AUTHENTIK_CUSTOMER_APPS || '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .flatMap((entry): AuthentikApp[] => {
      const sep = entry.indexOf(':');
      const appSlug = sep < 0 ? '' : entry.slice(0, sep).trim();
      const clientId = sep < 0 ? '' : entry.slice(sep + 1).trim();
      if (!appSlug || !clientId) {
        console.warn(
          `[verifyAuthentikJwt] ignoring malformed AUTHENTIK_CUSTOMER_APPS entry "${entry}" (expected slug:client_id)`,
        );
        return [];
      }
      return [{ slug: appSlug, clientId }];
    });

  return [primaryApp(), ...extra];
}

/**
 * Which application's key set, issuer and client id the token is held to.
 *
 * A caller that names the issuer decides for itself — that is how the mechanic
 * middleware keeps mechanic tokens on the mechanic key set and, just as
 * importantly, keeps customer tokens off it. Otherwise the token's own `iss`
 * picks the application, and is trusted only as a lookup key: the match still
 * has to sign, issue and be audienced correctly below, and an unknown or forged
 * `iss` falls through to the primary client and fails there.
 */
function resolveApp(issuer: string | undefined, tokenIssuer: string | undefined): AuthentikApp {
  if (issuer) {
    return mechanicSlug && issuer.startsWith(issuerFor(mechanicSlug))
      ? {
          slug: mechanicSlug,
          clientId: process.env.AUTHENTIK_MECHANIC_FREELAND_CLIENT_ID || '',
        }
      : primaryApp();
  }

  return customerApps().find((app) => tokenIssuer === issuerFor(app.slug)) ?? primaryApp();
}

/**
 * The routing claims of a bearer token, for logging a rejection. Never includes
 * the token itself or any claim that identifies the user.
 */
export function describeToken(token: string): string {
  const decoded = jwt.decode(token, { complete: true });
  if (!decoded || typeof decoded.payload === 'string') {
    return `token=not-a-jwt segments=${token.split('.').length} length=${token.length}`;
  }

  const { iss, aud, azp } = decoded.payload as { iss?: unknown; aud?: unknown; azp?: unknown };
  return `iss=${String(iss)} aud=${JSON.stringify(aud)} azp=${String(azp)} kid=${String((decoded.header as jwt.JwtHeader).kid)}`;
}

export async function verifyAuthentikJwt(
  token: string,
  audience?: string,
  issuer?: string,
): Promise<Record<string, unknown>> {
  const decoded = jwt.decode(token, { complete: true });
  if (!decoded || typeof decoded.payload === 'string') {
    // jsonwebtoken's own wording here is "jwt malformed", which reads as a
    // corrupted JWT. What actually arrives is usually a value that was never a
    // JWT at all — an opaque token from another grant, or a placeholder bearer.
    throw new Error('bearer token is not a JWT');
  }

  const kid = (decoded.header as jwt.JwtHeader).kid;
  const tokenIssuer = typeof decoded.payload.iss === 'string' ? decoded.payload.iss : undefined;

  // Which application the token belongs to decides which key set can verify it,
  // and which client id its `aud` must carry.
  const app = resolveApp(issuer, tokenIssuer);

  // jwks_uri and issuer come from the provider's own discovery document, so a
  // provider that lays them out differently needs no change here. Falls back to
  // the stock paths when discovery cannot be reached.
  const endpoints = await getOidcEndpoints(app.slug);

  const expectedIssuer = issuer || endpoints.issuer;

  const signingKey = await jwksClientFor(endpoints.jwksUri).getSigningKey(kid);
  const publicKey = signingKey.getPublicKey();

  return jwt.verify(token, publicKey, {
    issuer: expectedIssuer,
    audience: audience || app.clientId,
  }) as Record<string, unknown>;
}

/**
 * Rejects anything that is not an Authentik *access* token.
 *
 * Both token types are RS256-signed by the same keys, carry the same `iss` and
 * the same `aud`, so verifyAuthentikJwt alone cannot tell them apart — an
 * id_token would sail straight through it. That matters because an id_token is
 * handed to the client as a statement *about* the user, not as a credential
 * for calling anything, and Authentik happily mints one for scopes this API
 * would never authorize.
 *
 * Two tells, in order of certainty:
 *
 *  - `nonce` and `at_hash` are id_token-only claims (OIDC Core §2, §3.1.3.6).
 *    The mobile app sends a nonce on every authorization request, so its
 *    id_token always carries one. Always fatal.
 *  - `scope` appears on access tokens and never on id_tokens. Required by
 *    default; a provider that omits it can set AUTHENTIK_REQUIRE_SCOPE_CLAIM
 *    to `false`, which leaves the two claim checks above as the only guard.
 */
export function assertAccessToken(payload: Record<string, unknown>): void {
  if ('nonce' in payload || 'at_hash' in payload) {
    throw new Error('id_token presented as a bearer credential; only access tokens are accepted');
  }

  if (process.env.AUTHENTIK_REQUIRE_SCOPE_CLAIM === 'false') return;

  const scope = payload.scope;
  if (typeof scope !== 'string' || !scope.trim()) {
    throw new Error('bearer token carries no scope claim, so it is not an access token');
  }
}

const BACKCHANNEL_LOGOUT_EVENT = 'http://schemas.openid.net/event/backchannel-logout';
// Spec (OIDC Back-Channel Logout 1.0) says receivers SHOULD reject stale
// logout tokens; this is the replay window we accept.
const LOGOUT_TOKEN_MAX_AGE_SECONDS = 300;
const CLOCK_SKEW_SECONDS = 60;

// Verifies an OIDC back-channel logout_token: same JWKS/iss/aud verification
// as access tokens, plus the logout-token-specific claims — the `events`
// claim must contain the backchannel-logout member, `nonce` must be absent,
// `iat` must be fresh, and a `sub` or `sid` must identify what to log out.
// Throws on any violation.
export async function verifyLogoutToken(
  token: string,
  audience?: string,
  issuer?: string,
): Promise<Record<string, unknown>> {
  const payload = await verifyAuthentikJwt(token, audience, issuer);

  const events = payload.events as Record<string, unknown> | undefined;
  if (!events || !(BACKCHANNEL_LOGOUT_EVENT in events)) {
    throw new Error('logout_token is missing the backchannel-logout events claim');
  }
  if ('nonce' in payload) {
    throw new Error('logout_token must not contain a nonce claim');
  }
  const iat = typeof payload.iat === 'number' ? payload.iat : undefined;
  const now = Math.floor(Date.now() / 1000);
  if (!iat || now - iat > LOGOUT_TOKEN_MAX_AGE_SECONDS || iat - now > CLOCK_SKEW_SECONDS) {
    throw new Error('logout_token iat is missing, too old, or in the future');
  }
  if (!payload.sub && !payload.sid) {
    throw new Error('logout_token must contain a sub or sid claim');
  }

  return payload;
}

// Returns the Authorization bearer value when it is a JWT-shaped token, or
// undefined when the header is absent or carries the opaque session UUID.
// Callers that need "the access token the client presented, if any" (logout,
// token rotation) share this instead of re-implementing the regex.
export function extractNonUuidBearer(req: Request): string | undefined {
  const raw = (req.headers.authorization?.match(/^Bearer (.+)$/i) ?? [])[1] ?? '';
  return raw && !UUID_RE.test(raw) ? raw : undefined;
}
