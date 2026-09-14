import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request } from 'express';
import jwt from 'jsonwebtoken';

// Set env vars before the module is imported so its module-level baseUrl/slug
// constants are computed with the right values.
const hoisted = vi.hoisted(() => {
  process.env.AUTHENTIK_URL = 'https://authentik.example.com';
  process.env.AUTHENTIK_APP_SLUG = 'autofik';
  process.env.AUTHENTIK_CLIENT_ID = 'test-client-id';
  // These tests pin the endpoints, so no discovery call should be attempted.
  process.env.AUTHENTIK_OIDC_DISCOVERY = 'false';

  return {
    mockGetSigningKey: vi.fn(),
  };
});

vi.mock('jwks-rsa', () => ({
  default: vi.fn(() => ({ getSigningKey: hoisted.mockGetSigningKey })),
}));

import {
  verifyAuthentikJwt,
  verifyLogoutToken,
  extractNonUuidBearer,
  describeToken,
} from '../../src/utils/authVerifyUtiles';

// The JWKS mock returns this string as the "public key"; we sign test tokens
// with the same string (HS256) so jwt.verify passes natively.
const JWKS_TEST_SECRET = 'test-jwks-signing-secret';
const ISSUER = 'https://authentik.example.com/application/o/autofik/';
const AUDIENCE = 'test-client-id';

const BCL_EVENT = 'http://schemas.openid.net/event/backchannel-logout';

function signLogoutToken(payload: Record<string, unknown>, opts?: { noIat?: boolean }) {
  return jwt.sign(payload, JWKS_TEST_SECRET, {
    algorithm: 'HS256',
    issuer: ISSUER,
    audience: AUDIENCE,
    ...(opts?.noIat ? { noTimestamp: true } : {}),
  });
}

const MOBILE_SLUG = 'autofik-mobile';
const MOBILE_CLIENT_ID = 'mobile-client-id';
const MOBILE_ISSUER = `https://authentik.example.com/application/o/${MOBILE_SLUG}/`;

describe('verifyAuthentikJwt', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
    delete process.env.AUTHENTIK_CUSTOMER_APPS;
  });

  const sign = (issuer: string, audience: string) =>
    jwt.sign({ preferred_username: '15551234567' }, JWKS_TEST_SECRET, {
      algorithm: 'HS256',
      issuer,
      audience,
    });

  it('verifies a token from the primary customer application', async () => {
    const payload = await verifyAuthentikJwt(sign(ISSUER, AUDIENCE));

    expect(payload.preferred_username).toBe('15551234567');
  });

  it('verifies a token from an application listed in AUTHENTIK_CUSTOMER_APPS', async () => {
    process.env.AUTHENTIK_CUSTOMER_APPS = `${MOBILE_SLUG}:${MOBILE_CLIENT_ID}`;

    const payload = await verifyAuthentikJwt(sign(MOBILE_ISSUER, MOBILE_CLIENT_ID));

    expect(payload.preferred_username).toBe('15551234567');
  });

  it('rejects a token from an application that is not listed', async () => {
    await expect(verifyAuthentikJwt(sign(MOBILE_ISSUER, MOBILE_CLIENT_ID))).rejects.toThrow(
      /audience|issuer/,
    );
  });

  it('holds a listed application to its own client id, not the primary one', async () => {
    process.env.AUTHENTIK_CUSTOMER_APPS = `${MOBILE_SLUG}:${MOBILE_CLIENT_ID}`;

    await expect(verifyAuthentikJwt(sign(MOBILE_ISSUER, AUDIENCE))).rejects.toThrow(/audience/);
  });

  it('ignores a malformed AUTHENTIK_CUSTOMER_APPS entry', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    process.env.AUTHENTIK_CUSTOMER_APPS = `no-client-id, ${MOBILE_SLUG}:${MOBILE_CLIENT_ID}`;

    const payload = await verifyAuthentikJwt(sign(MOBILE_ISSUER, MOBILE_CLIENT_ID));

    expect(payload.preferred_username).toBe('15551234567');
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it("keeps a caller-declared issuer authoritative over the token's own", async () => {
    process.env.AUTHENTIK_CUSTOMER_APPS = `${MOBILE_SLUG}:${MOBILE_CLIENT_ID}`;

    await expect(
      verifyAuthentikJwt(sign(MOBILE_ISSUER, MOBILE_CLIENT_ID), undefined, ISSUER),
    ).rejects.toThrow(/issuer|audience/);
  });

  it('reports a non-JWT bearer as such instead of "jwt malformed"', async () => {
    await expect(verifyAuthentikJwt('opaque-token-value')).rejects.toThrow(/not a JWT/);
  });
});

describe('describeToken', () => {
  it('reports the routing claims of a JWT without the token itself', () => {
    const token = jwt.sign({ sub: 'x' }, JWKS_TEST_SECRET, {
      algorithm: 'HS256',
      issuer: MOBILE_ISSUER,
      audience: MOBILE_CLIENT_ID,
    });

    const description = describeToken(token);

    expect(description).toContain(MOBILE_ISSUER);
    expect(description).toContain(MOBILE_CLIENT_ID);
    expect(description).not.toContain(token);
  });

  it('says so when the bearer is not a JWT at all', () => {
    expect(describeToken('opaque-token-value')).toContain('not-a-jwt');
  });
});

describe('verifyLogoutToken', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
  });

  it('returns the payload for a valid logout token with sub and events', async () => {
    const token = signLogoutToken({ sub: 'hashed-sub', events: { [BCL_EVENT]: {} } });

    const payload = await verifyLogoutToken(token);

    expect(payload.sub).toBe('hashed-sub');
  });

  it('accepts a sid-only logout token', async () => {
    const token = signLogoutToken({ sid: 'session-id', events: { [BCL_EVENT]: {} } });

    const payload = await verifyLogoutToken(token);

    expect(payload.sid).toBe('session-id');
  });

  it('rejects a token signed with the wrong key', async () => {
    const token = jwt.sign({ sub: 'hashed-sub', events: { [BCL_EVENT]: {} } }, 'attacker-secret', {
      algorithm: 'HS256',
      issuer: ISSUER,
      audience: AUDIENCE,
    });

    await expect(verifyLogoutToken(token)).rejects.toThrow();
  });

  it('rejects a token without the backchannel-logout events claim', async () => {
    const token = signLogoutToken({ sub: 'hashed-sub' });

    await expect(verifyLogoutToken(token)).rejects.toThrow(/events claim/);
  });

  it('rejects a token whose events claim lacks the backchannel-logout member', async () => {
    const token = signLogoutToken({ sub: 'hashed-sub', events: { 'urn:other:event': {} } });

    await expect(verifyLogoutToken(token)).rejects.toThrow(/events claim/);
  });

  it('rejects a token containing a nonce claim (spec requirement)', async () => {
    const token = signLogoutToken({ sub: 'hashed-sub', nonce: 'abc', events: { [BCL_EVENT]: {} } });

    await expect(verifyLogoutToken(token)).rejects.toThrow(/nonce/);
  });

  it('rejects a token with neither sub nor sid', async () => {
    const token = signLogoutToken({ events: { [BCL_EVENT]: {} } });

    await expect(verifyLogoutToken(token)).rejects.toThrow(/sub or sid/);
  });

  it('rejects a replayed token whose iat is too old', async () => {
    const staleIat = Math.floor(Date.now() / 1000) - 400; // > 300s window
    const token = signLogoutToken(
      { sub: 'hashed-sub', iat: staleIat, events: { [BCL_EVENT]: {} } },
      { noIat: true },
    );

    await expect(verifyLogoutToken(token)).rejects.toThrow(/iat/);
  });

  it('rejects a token without any iat', async () => {
    const token = signLogoutToken(
      { sub: 'hashed-sub', events: { [BCL_EVENT]: {} } },
      { noIat: true },
    );

    await expect(verifyLogoutToken(token)).rejects.toThrow(/iat/);
  });
});

describe('extractNonUuidBearer', () => {
  const asReq = (authorization?: string) =>
    ({ headers: authorization ? { authorization } : {} }) as unknown as Request;

  it('returns the bearer value for a JWT-shaped token', () => {
    expect(extractNonUuidBearer(asReq('Bearer abc.def.ghi'))).toBe('abc.def.ghi');
  });

  it('returns undefined for a session-UUID bearer', () => {
    expect(
      extractNonUuidBearer(asReq('Bearer 11111111-1111-1111-1111-111111111111')),
    ).toBeUndefined();
  });

  it('returns undefined when the Authorization header is missing or malformed', () => {
    expect(extractNonUuidBearer(asReq())).toBeUndefined();
    expect(extractNonUuidBearer(asReq('Basic dXNlcjpwYXNz'))).toBeUndefined();
  });
});
