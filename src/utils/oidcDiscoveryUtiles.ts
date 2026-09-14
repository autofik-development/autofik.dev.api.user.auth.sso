// Resolves an Authentik application's OIDC endpoints from its discovery
// document, so the paths this service calls are the provider's to choose
// rather than string-built here.
//
// Everything degrades to the stock Authentik layout, which is what the code
// used before discovery existed. That matters more here than it looks: JWKS and
// the expected issuer gate every authenticated request, so a discovery outage
// must not be able to lock users out. Trusting the document is safe because it
// only ever supplies URLs — a wrong one fails closed at signature or issuer
// verification instead of being believed.

export interface OidcEndpoints {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  userinfoEndpoint: string;
  endSessionEndpoint: string;
  jwksUri: string;
}

// Discovery is a network call on the authentication path, so it is capped
// tightly and its answer reused for the life of the cache entry.
const DISCOVERY_TIMEOUT_MS = 2000;
const CACHE_TTL_MS = 60 * 60 * 1000;
// A failed lookup is retried far sooner than a successful one is refreshed,
// but not on every request — that would put a dead DNS lookup in front of
// every login while the provider is down.
const FAILURE_RETRY_MS = 60 * 1000;

interface CacheEntry {
  endpoints: OidcEndpoints;
  discovered: boolean;
  at: number;
}

const cache = new Map<string, CacheEntry>();

function baseUrl(): string {
  return (process.env.AUTHENTIK_URL || '').replace(/\/$/, '');
}

/** Stock Authentik paths for an application slug. */
export function fallbackEndpoints(slug: string): OidcEndpoints {
  const base = baseUrl();
  const app = `${base}/application/o/${slug}`;

  return {
    issuer: `${app}/`,
    authorizationEndpoint: `${base}/application/o/authorize/`,
    tokenEndpoint: `${base}/application/o/token/`,
    userinfoEndpoint: `${base}/application/o/userinfo/`,
    endSessionEndpoint: `${app}/end-session/`,
    jwksUri: `${app}/jwks/`,
  };
}

export function discoveryUrl(slug: string): string {
  return `${baseUrl()}/application/o/${slug}/.well-known/openid-configuration`;
}

function discoveryEnabled(): boolean {
  // Opt-out rather than opt-in: a standards-compliant provider publishes the
  // document, and a deployment that cannot reach it can pin the fallback.
  return process.env.AUTHENTIK_OIDC_DISCOVERY !== 'false';
}

async function fetchDiscovery(slug: string): Promise<OidcEndpoints | null> {
  try {
    const response = await fetch(discoveryUrl(slug), {
      signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
      headers: { Accept: 'application/json' },
    });

    if (!response.ok) return null;

    const doc = (await response.json()) as Record<string, unknown>;
    const pick = (key: string, fallback: string): string =>
      typeof doc[key] === 'string' && doc[key] ? (doc[key] as string) : fallback;

    const fallback = fallbackEndpoints(slug);

    // Member by member, so a partial document degrades one field at a time.
    return {
      issuer: pick('issuer', fallback.issuer),
      authorizationEndpoint: pick('authorization_endpoint', fallback.authorizationEndpoint),
      tokenEndpoint: pick('token_endpoint', fallback.tokenEndpoint),
      userinfoEndpoint: pick('userinfo_endpoint', fallback.userinfoEndpoint),
      endSessionEndpoint: pick('end_session_endpoint', fallback.endSessionEndpoint),
      jwksUri: pick('jwks_uri', fallback.jwksUri),
    };
  } catch (err) {
    console.warn(
      `[oidcDiscovery] lookup failed for slug=${slug}, using stock endpoints:`,
      err instanceof Error ? err.message : err,
    );
    return null;
  }
}

/**
 * The endpoints for `slug`, discovered if possible and cached.
 *
 * Never rejects: a provider that cannot be reached yields the stock layout.
 */
export async function getOidcEndpoints(slug: string): Promise<OidcEndpoints> {
  const cached = cache.get(slug);
  const now = Date.now();

  if (cached) {
    const ttl = cached.discovered ? CACHE_TTL_MS : FAILURE_RETRY_MS;
    if (now - cached.at < ttl) return cached.endpoints;
  }

  if (!discoveryEnabled()) {
    const endpoints = fallbackEndpoints(slug);
    cache.set(slug, { endpoints, discovered: false, at: now });
    return endpoints;
  }

  const discovered = await fetchDiscovery(slug);
  const endpoints = discovered ?? fallbackEndpoints(slug);

  cache.set(slug, { endpoints, discovered: discovered !== null, at: now });
  return endpoints;
}

/** Drops the cache. Exported for tests and for a config reload. */
export function resetOidcDiscoveryCache(): void {
  cache.clear();
}
