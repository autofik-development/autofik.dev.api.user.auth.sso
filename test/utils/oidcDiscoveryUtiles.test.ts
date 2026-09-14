import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.AUTHENTIK_URL = 'https://authentik.example.com/';
});

import {
  discoveryUrl,
  fallbackEndpoints,
  getOidcEndpoints,
  resetOidcDiscoveryCache,
} from '../../src/utils/oidcDiscoveryUtiles';

const SLUG = 'authentik-mobile-backup';
const BASE = 'https://authentik.example.com';

function discoveryDocument(overrides: Record<string, unknown> = {}) {
  return {
    issuer: `${BASE}/application/o/${SLUG}/`,
    authorization_endpoint: `${BASE}/application/o/authorize/`,
    token_endpoint: `${BASE}/application/o/token/`,
    userinfo_endpoint: `${BASE}/application/o/userinfo/`,
    end_session_endpoint: `${BASE}/application/o/${SLUG}/end-session/`,
    jwks_uri: `${BASE}/application/o/${SLUG}/jwks/`,
    ...overrides,
  };
}

function mockFetch(impl: () => Promise<unknown>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(impl as typeof fetch);
}

describe('oidc discovery', () => {
  beforeEach(() => {
    resetOidcDiscoveryCache();
    process.env.AUTHENTIK_OIDC_DISCOVERY = 'true';
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.AUTHENTIK_OIDC_DISCOVERY;
  });

  it('builds the discovery url for an application slug', () => {
    expect(discoveryUrl(SLUG)).toBe(
      `${BASE}/application/o/${SLUG}/.well-known/openid-configuration`,
    );
  });

  it('falls back to the stock Authentik layout', () => {
    expect(fallbackEndpoints(SLUG)).toEqual({
      issuer: `${BASE}/application/o/${SLUG}/`,
      authorizationEndpoint: `${BASE}/application/o/authorize/`,
      tokenEndpoint: `${BASE}/application/o/token/`,
      userinfoEndpoint: `${BASE}/application/o/userinfo/`,
      endSessionEndpoint: `${BASE}/application/o/${SLUG}/end-session/`,
      jwksUri: `${BASE}/application/o/${SLUG}/jwks/`,
    });
  });

  it('prefers what the provider publishes over the stock paths', async () => {
    mockFetch(async () => ({
      ok: true,
      json: async () => discoveryDocument({ jwks_uri: 'https://keys.example.com/custom/jwks' }),
    }));

    const endpoints = await getOidcEndpoints(SLUG);

    expect(endpoints.jwksUri).toBe('https://keys.example.com/custom/jwks');
  });

  it('fills in only the members a partial document omits', async () => {
    mockFetch(async () => ({
      ok: true,
      json: async () => ({ issuer: 'https://issuer.example.com/' }),
    }));

    const endpoints = await getOidcEndpoints(SLUG);

    expect(endpoints.issuer).toBe('https://issuer.example.com/');
    expect(endpoints.jwksUri).toBe(`${BASE}/application/o/${SLUG}/jwks/`);
  });

  it('falls back rather than throwing when the provider is unreachable', async () => {
    mockFetch(async () => {
      throw new Error('ECONNREFUSED');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    // A discovery outage must never be able to lock users out.
    await expect(getOidcEndpoints(SLUG)).resolves.toEqual(fallbackEndpoints(SLUG));
    warn.mockRestore();
  });

  it('falls back on a non-2xx discovery response', async () => {
    mockFetch(async () => ({ ok: false, json: async () => ({}) }));

    await expect(getOidcEndpoints(SLUG)).resolves.toEqual(fallbackEndpoints(SLUG));
  });

  it('reads the document once and serves the rest from cache', async () => {
    const fetchSpy = mockFetch(async () => ({ ok: true, json: async () => discoveryDocument() }));

    await getOidcEndpoints(SLUG);
    await getOidcEndpoints(SLUG);
    await getOidcEndpoints(SLUG);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('caches each application slug separately', async () => {
    const fetchSpy = mockFetch(async () => ({ ok: true, json: async () => discoveryDocument() }));

    await getOidcEndpoints(SLUG);
    await getOidcEndpoints('authentik-mechanic-freeland');

    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('skips the network entirely when discovery is turned off', async () => {
    process.env.AUTHENTIK_OIDC_DISCOVERY = 'false';
    const fetchSpy = mockFetch(async () => ({ ok: true, json: async () => discoveryDocument() }));

    await expect(getOidcEndpoints(SLUG)).resolves.toEqual(fallbackEndpoints(SLUG));
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
