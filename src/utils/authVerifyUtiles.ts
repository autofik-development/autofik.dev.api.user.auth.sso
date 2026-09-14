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

export async function verifyAuthentikJwt(
  token: string,
  audience?: string,
  issuer?: string,
): Promise<Record<string, unknown>> {
  const decoded = jwt.decode(token, { complete: true });
  const kid = (decoded?.header as jwt.JwtHeader)?.kid;

  // Which application the token belongs to decides which key set can verify
  // it. The caller says so by passing the mechanic issuer; everything else is
  // a customer token.
  const isMechanic =
    !!mechanicSlug && !!issuer?.startsWith(`${baseUrl}/application/o/${mechanicSlug}/`);
  const appSlug = isMechanic ? mechanicSlug : slug;

  // jwks_uri and issuer come from the provider's own discovery document, so a
  // provider that lays them out differently needs no change here. Falls back to
  // the stock paths when discovery cannot be reached.
  const endpoints = await getOidcEndpoints(appSlug);

  const expectedIssuer = issuer || endpoints.issuer;

  const signingKey = await jwksClientFor(endpoints.jwksUri).getSigningKey(kid);
  const publicKey = signingKey.getPublicKey();

  return jwt.verify(token, publicKey, {
    issuer: expectedIssuer,
    audience: audience || process.env.AUTHENTIK_CLIENT_ID,
  }) as Record<string, unknown>;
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
