import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';

const UUID_SESSION = '11111111-1111-1111-1111-111111111111';

// Set env vars before the middleware module is imported so the module-level
// `baseUrl` and `slug` constants are computed with the right values.
const hoisted = vi.hoisted(() => {
  process.env.AUTHENTIK_URL = 'https://authentik.example.com';
  process.env.AUTHENTIK_APP_SLUG = 'autofik';
  process.env.AUTHENTIK_CLIENT_ID = 'test-client-id';

  const mockTokenRepoFindOne = vi.fn();

  return {
    mockTokenRepoFindOne,
    // Session-by-id lookups go through find() so they cost one query (see
    // findSessionWithUser). By default it serves whatever findOne is stubbed with,
    // so a test stubs "the session row" in one place.
    mockTokenRepoFind: vi.fn(async (opts: unknown) => {
      const session = await mockTokenRepoFindOne(opts);
      return session ? [session] : [];
    }),
    mockUserRepoFindOne: vi.fn(),
    mockGetSigningKey: vi.fn(),
    // Default: no Redis binding — JWTs take the legacy preferred_username path,
    // matching the pre-binding behavior the older tests were written against.
    mockResolveAccessTokenSession: vi.fn(async (): Promise<string | null> => null),
    // Passes through to the real verifier (driven by the jose mock below);
    // a test overrides it only to fail the verification step itself.
    mockVerifyAuthentikJwt: vi.fn(),
  };
});

vi.mock('../../src/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/utils')>();
  hoisted.mockVerifyAuthentikJwt.mockImplementation(actual.verifyAuthentikJwt);
  return {
    ...actual,
    resolveAccessTokenSession: hoisted.mockResolveAccessTokenSession,
    verifyAuthentikJwt: hoisted.mockVerifyAuthentikJwt,
  };
});

vi.mock('../../src/config/postgresqlConfigs', () => ({
  AppDataSource: {
    getRepository: vi.fn((entity: { name: string }) => {
      if (entity?.name === 'VerifyToken') {
        return { findOne: hoisted.mockTokenRepoFindOne, find: hoisted.mockTokenRepoFind };
      }
      return { findOne: hoisted.mockUserRepoFindOne };
    }),
  },
}));

// jose fetches the JWKS over HTTP; stand in a key getter driven by
// mockGetSigningKey so each test picks the "public key" (an HS256 secret).
vi.mock('jose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('jose')>();
  return {
    ...actual,
    createRemoteJWKSet: vi.fn(() => async () => {
      const key = await hoisted.mockGetSigningKey();
      return new TextEncoder().encode(key.getPublicKey());
    }),
  };
});

import {
  requireAuth,
  requireAuthForSetup,
  requireAuthForVerifyToken,
} from '../../src/middleware/userMiddleware';
import { TokenStatus, UserStatus } from '../../src/enum';
import { SessionStoreUnavailableError } from '../../src/utils';

// The JWKS mock will return this string as the "public key".
// We sign our test JWTs with the same string so jwt.verify passes natively —
// no need to mock jwt.verify itself.
const JWKS_TEST_SECRET = 'test-jwks-signing-secret';
const ISSUER = 'https://authentik.example.com/application/o/autofik/';
const AUDIENCE = 'test-client-id';

const FAKE_JWT = jwt.sign(
  { preferred_username: '15551234567' },
  JWKS_TEST_SECRET,
  { algorithm: 'HS256', issuer: ISSUER, audience: AUDIENCE },
);

// A structurally valid JWT that carries no preferred_username claim, used to
// exercise the "no claim, and no binding" 401 branch.
const NO_CLAIM_JWT = jwt.sign(
  { sub: 'authentik-sub-1' },
  JWKS_TEST_SECRET,
  { algorithm: 'HS256', issuer: ISSUER, audience: AUDIENCE },
);

function makeReqRes(authHeader?: string) {
  const req = {
    headers: authHeader ? { authorization: authHeader } : {},
  } as unknown as Request;

  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const res = { status } as unknown as Response;
  const next = vi.fn();

  return { req, res, json, status, next };
}

// ── requireAuthForSetup ──────────────────────────────────────────────────────
// Same shape as requireAuth, but (like requireAuthForVerifyToken) doesn't
// filter sessions by TokenStatus.SUCCESS — this guard runs during initial
// profile setup, before a session has ever reached SUCCESS. Unlike
// requireAuthForVerifyToken, a suspended user still gets the generic
// invalid-token 401 (not "user not complete profile").

describe('requireAuthForSetup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 401 when Authorization header is missing', async () => {
    const { req, res, next, status } = makeReqRes();
    await requireAuthForSetup(req, res, next);
    expect(status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  describe('UUID session path', () => {
    it('returns 401 when session is not found in DB', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
      const { req, res, next, status } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuthForSetup(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('does not filter by TokenStatus — an UNAUTH session still resolves', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
      const { req, res, next } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuthForSetup(req, res, next);

      const callArg = hoisted.mockTokenRepoFindOne.mock.calls[0][0] as Record<string, unknown>;
      const where = callArg.where as Record<string, unknown>;
      expect(where.id).toBe(UUID_SESSION);
      expect(where.status).toBeUndefined();
      expect(where.expiresAt).toBeDefined();
    });

    it('returns 401 for a suspended user', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: UUID_SESSION,
        deviceId: 'device-1',
        user: { id: 'user-1', role: 'user', userStatus: UserStatus.SUSPENDED },
      });
      const { req, res, next, status } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuthForSetup(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('calls next() and attaches auth for a valid active session', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: UUID_SESSION,
        deviceId: 'device-1',
        user: { id: 'user-1', role: 'user', userStatus: UserStatus.ACTIVE },
      });
      const { req, res, next } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuthForSetup(req, res, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(req.auth).toMatchObject({
        sub: 'user-1',
        deviceId: 'device-1',
        role: 'user',
        sessionId: UUID_SESSION,
      });
    });

    it('returns 503 (retryable), not 401, when the DB lookup throws', async () => {
      hoisted.mockTokenRepoFindOne.mockRejectedValue(new Error('DB unavailable'));
      const { req, res, next, status, json } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuthForSetup(req, res, next);
      expect(status).toHaveBeenCalledWith(503);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'SESSION_STORE_UNAVAILABLE' }),
      );
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('Authentik JWT path', () => {
    it('returns 503 (retryable) when Authentik keys cannot be fetched', async () => {
      hoisted.mockGetSigningKey.mockRejectedValue(new Error('JWKS unavailable'));
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForSetup(req, res, next);
      expect(status).toHaveBeenCalledWith(503);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 (not retryable) when no Authentik key matches the token kid', async () => {
      const { errors } = await import('jose');
      hoisted.mockGetSigningKey.mockRejectedValue(new errors.JWKSNoMatchingKey());
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForSetup(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 when JWKS returns wrong key (signature mismatch)', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => 'wrong-secret' });
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForSetup(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 503 and handles a non-Error rejection from the session lookup gracefully', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockResolveAccessTokenSession.mockRejectedValueOnce('redis exploded');
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForSetup(req, res, next);
      expect(status).toHaveBeenCalledWith(503);
      expect(next).not.toHaveBeenCalled();
      expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
    });

    it('returns 401 when no local user matches the JWT preferred_username', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockUserRepoFindOne.mockResolvedValue(null);
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForSetup(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 when the JWT carries no preferred_username claim and no binding exists', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      const { req, res, next, status } = makeReqRes(`Bearer ${NO_CLAIM_JWT}`);
      await requireAuthForSetup(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
      expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
    });

    it('calls next() and attaches auth for a valid Authentik JWT', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockUserRepoFindOne.mockResolvedValue({
        id: 'user-1',
        phoneNumber: '+15551234567',
        role: 'user',
      });
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: 'session-1',
        deviceId: 'device-1',
      });
      const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForSetup(req, res, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(req.auth).toMatchObject({
        sub: 'user-1',
        role: 'user',
        sessionId: 'session-1',
        deviceId: 'device-1',
      });
      const callArg = hoisted.mockTokenRepoFindOne.mock.calls[0][0] as Record<string, unknown>;
      const where = callArg.where as Record<string, unknown>;
      expect(where.userId).toBe('user-1');
      expect(where.status).toBeUndefined();
    });

    it('returns 401 when JWT is valid but no active session exists — e.g. after logout', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockUserRepoFindOne.mockResolvedValue({
        id: 'user-1',
        phoneNumber: '+15551234567',
        role: 'user',
      });
      hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForSetup(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('bound/revoked access tokens', () => {
    beforeEach(() => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
    });

    it('returns 401 for a signature-valid JWT that was marked revoked (logout)', async () => {
      hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('revoked');

      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForSetup(req, res, next);

      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
      expect(hoisted.mockTokenRepoFindOne).not.toHaveBeenCalled();
      expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
    });

    it('authenticates a bound JWT against exactly its own session', async () => {
      hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: 'bound-session-1',
        deviceId: 'device-9',
        user: { id: 'user-1', role: 'user', userStatus: UserStatus.ACTIVE },
      });

      const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForSetup(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(req.auth).toMatchObject({
        sub: 'user-1',
        deviceId: 'device-9',
        sessionId: 'bound-session-1',
      });
      expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
    });

    it('returns 401 when the bound session is revoked or expired — no legacy fallback', async () => {
      hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
      hoisted.mockTokenRepoFindOne.mockResolvedValue(null);

      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForSetup(req, res, next);

      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
      expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
    });

    it('returns 401 for a bound session whose user is suspended', async () => {
      hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: 'bound-session-1',
        deviceId: 'device-9',
        user: { id: 'user-1', role: 'user', userStatus: UserStatus.SUSPENDED },
      });

      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForSetup(req, res, next);

      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('falls back to the legacy preferred_username path when no binding exists', async () => {
      hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce(null);
      hoisted.mockUserRepoFindOne.mockResolvedValue({
        id: 'user-1',
        phoneNumber: '+15551234567',
        role: 'user',
        userStatus: UserStatus.ACTIVE,
      });
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: 'legacy-session-1',
        deviceId: 'device-1',
        user: { id: 'user-1' },
      });

      const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForSetup(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(hoisted.mockUserRepoFindOne).toHaveBeenCalled();
      expect(req.auth).toMatchObject({ sub: 'user-1', sessionId: 'legacy-session-1' });
    });
  });
});

describe('requireAuth', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 401 when Authorization header is missing', async () => {
    const { req, res, next, status } = makeReqRes();
    await requireAuth(req, res, next);
    expect(status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  // ── UUID SESSION PATH ──────────────────────────────────────────────────────

  describe('UUID session path', () => {
    it('returns 401 when session is not found in DB', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
      const { req, res, next, status } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuth(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 when session is expired — DB returns null due to expiresAt filter (Vuln 2 fix)', async () => {
      // The MoreThan(new Date()) clause causes the DB to return null for expired rows.
      // Simulate that: mockResolvedValue(null) already set in beforeEach.
      const { req, res, next, status } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuth(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('passes expiresAt MoreThan constraint to the DB query (Vuln 2 fix)', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
      const { req, res, next } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuth(req, res, next);

      const callArg = hoisted.mockTokenRepoFindOne.mock.calls[0][0] as Record<string, unknown>;
      const where = callArg.where as Record<string, unknown>;
      expect(where.id).toBe(UUID_SESSION);
      expect(where.expiresAt).toBeDefined();
    });

    it('returns 401 for a suspended user', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: UUID_SESSION,
        deviceId: 'device-1',
        status: TokenStatus.SUCCESS,
        user: { id: 'user-1', role: 'user', userStatus: UserStatus.SUSPENDED },
      });
      const { req, res, next, status } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuth(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('calls next() and attaches auth for a valid active session', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: UUID_SESSION,
        deviceId: 'device-1',
        status: TokenStatus.SUCCESS,
        user: { id: 'user-1', role: 'user', userStatus: UserStatus.ACTIVE },
      });
      const { req, res, next } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuth(req, res, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(req.auth).toMatchObject({
        sub: 'user-1',
        deviceId: 'device-1',
        role: 'user',
        sessionId: UUID_SESSION,
      });
    });

    it('returns 503 (retryable), not 401, when the DB lookup throws', async () => {
      hoisted.mockTokenRepoFindOne.mockRejectedValue(new Error('DB unavailable'));
      const { req, res, next, status, json } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuth(req, res, next);
      expect(status).toHaveBeenCalledWith(503);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'SESSION_STORE_UNAVAILABLE' }),
      );
      expect(next).not.toHaveBeenCalled();
    });
  });

  // ── AUTHENTIK JWT PATH ─────────────────────────────────────────────────────

  describe('Authentik JWT path', () => {
    it('returns 503 (retryable) when Authentik keys cannot be fetched', async () => {
      hoisted.mockGetSigningKey.mockRejectedValue(new Error('JWKS unavailable'));
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuth(req, res, next);
      expect(status).toHaveBeenCalledWith(503);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 when JWKS returns wrong key (signature mismatch)', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => 'wrong-secret' });
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuth(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 when the JWT carries no preferred_username claim and no binding exists', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      const { req, res, next, status } = makeReqRes(`Bearer ${NO_CLAIM_JWT}`);
      await requireAuth(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
      expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
    });

    it('returns 503 and handles a non-Error rejection from the session lookup gracefully', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockResolveAccessTokenSession.mockRejectedValueOnce('redis exploded');
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuth(req, res, next);
      expect(status).toHaveBeenCalledWith(503);
      expect(next).not.toHaveBeenCalled();
      expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
    });

    it('returns 401 when no local user matches the JWT preferred_username', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockUserRepoFindOne.mockResolvedValue(null);
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuth(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('calls next() and attaches auth for a valid Authentik JWT', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockUserRepoFindOne.mockResolvedValue({
        id: 'user-1',
        phoneNumber: '+15551234567',
        role: 'user',
      });
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: 'session-1',
        deviceId: 'device-1',
      });
      const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuth(req, res, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(req.auth).toMatchObject({
        sub: 'user-1',
        role: 'user',
        sessionId: 'session-1',
        deviceId: 'device-1',
      });
    });

    it('old accessToken still works after /token/refresh — JWTs cannot be revoked mid-lifetime', async () => {
      // After refresh the session row is still SUCCESS (only the stored OAuth2 refresh
      // token rotates internally). The old Authentik JWT keeps passing JWKS verification
      // until its exp claim lapses (~30 min). This is expected behaviour.
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockUserRepoFindOne.mockResolvedValue({
        id: 'user-1',
        phoneNumber: '+15551234567',
        role: 'user',
      });
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: 'session-1',
        deviceId: 'device-1',
        status: 'success', // session still active after refresh
      });

      const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuth(req, res, next);

      // Old JWT still accepted — session is active and signature is valid
      expect(next).toHaveBeenCalledTimes(1);
    });

    it('returns 401 when JWT is valid but no active session exists — e.g. after logout', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockUserRepoFindOne.mockResolvedValue({
        id: 'user-1',
        phoneNumber: '+15551234567',
        role: 'user',
      });
      // Session was revoked on logout (status → UNAUTH), DB returns null
      hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuth(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });
  });
});

// ── REDIS-BOUND TOKEN PATH ───────────────────────────────────────────────────
// These cover the token→session binding added by the full-token-lifecycle
// branch: a JWT bound to a session dies with that session, and a token marked
// revoked dies immediately, regardless of signature validity.

describe('requireAuth — bound/revoked access tokens', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
  });

  it('returns 401 for a signature-valid JWT that was marked revoked (logout)', async () => {
    hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('revoked');

    const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
    await requireAuth(req, res, next);

    expect(status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
    // Revocation must short-circuit before any DB lookup
    expect(hoisted.mockTokenRepoFindOne).not.toHaveBeenCalled();
    expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
  });

  it('authenticates a bound JWT against exactly its own session', async () => {
    hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
    hoisted.mockTokenRepoFindOne.mockResolvedValue({
      id: 'bound-session-1',
      deviceId: 'device-9',
      status: TokenStatus.SUCCESS,
      user: { id: 'user-1', role: 'user', userStatus: UserStatus.ACTIVE },
    });

    const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);
    await requireAuth(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.auth).toMatchObject({ sub: 'user-1', deviceId: 'device-9', sessionId: 'bound-session-1' });
    const where = (hoisted.mockTokenRepoFindOne.mock.calls[0][0] as Record<string, any>).where;
    expect(where.id).toBe('bound-session-1');
    // The bound path needs no claims — the phone-based user lookup must not run
    expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
  });

  it('returns 401 when the bound session is revoked or expired — no legacy fallback', async () => {
    hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
    hoisted.mockTokenRepoFindOne.mockResolvedValue(null);

    const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
    await requireAuth(req, res, next);

    expect(status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
    // A bound-but-dead token must NOT fall through to the preferred_username path
    expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
  });

  it('returns 401 for a bound session whose user is suspended', async () => {
    hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
    hoisted.mockTokenRepoFindOne.mockResolvedValue({
      id: 'bound-session-1',
      deviceId: 'device-9',
      status: TokenStatus.SUCCESS,
      user: { id: 'user-1', role: 'user', userStatus: UserStatus.SUSPENDED },
    });

    const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
    await requireAuth(req, res, next);

    expect(status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('falls back to the legacy preferred_username path when no binding exists', async () => {
    hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce(null);
    hoisted.mockUserRepoFindOne.mockResolvedValue({
      id: 'user-1',
      phoneNumber: '+15551234567',
      role: 'user',
      userStatus: UserStatus.ACTIVE,
    });
    hoisted.mockTokenRepoFindOne.mockResolvedValue({
      id: 'legacy-session-1',
      deviceId: 'device-1',
      status: TokenStatus.SUCCESS,
      user: { id: 'user-1' },
    });

    const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);
    await requireAuth(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(hoisted.mockUserRepoFindOne).toHaveBeenCalled();
    expect(req.auth).toMatchObject({ sub: 'user-1', sessionId: 'legacy-session-1' });
  });
});

// ── requireAuthForVerifyToken ────────────────────────────────────────────────
// Same shape as requireAuth, but (a) doesn't filter sessions by TokenStatus.SUCCESS
// and (b) a suspended user gets "user not complete profile" (401) instead of the
// generic invalid-token failure — verify-token is polled during profile setup,
// before a session ever reaches SUCCESS.

describe('requireAuthForVerifyToken', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 401 when Authorization header is missing', async () => {
    const { req, res, next, status } = makeReqRes();
    await requireAuthForVerifyToken(req, res, next);
    expect(status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  describe('UUID session path', () => {
    it('returns 401 when session is not found in DB', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
      const { req, res, next, status } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuthForVerifyToken(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('does not filter by TokenStatus — an UNAUTH session still resolves', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
      const { req, res, next } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuthForVerifyToken(req, res, next);

      const callArg = hoisted.mockTokenRepoFindOne.mock.calls[0][0] as Record<string, unknown>;
      const where = callArg.where as Record<string, unknown>;
      expect(where.id).toBe(UUID_SESSION);
      expect(where.status).toBeUndefined();
    });

    it('returns 401 "user not complete profile" for a suspended user', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: UUID_SESSION,
        deviceId: 'device-1',
        user: { id: 'user-1', role: 'user', userStatus: UserStatus.SUSPENDED },
      });
      const { req, res, next, status, json } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuthForVerifyToken(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'user not complete profile' }),
      );
      expect(next).not.toHaveBeenCalled();
    });

    it('calls next() and attaches auth for a valid active session, regardless of status', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: UUID_SESSION,
        deviceId: 'device-1',
        user: { id: 'user-1', role: 'user', userStatus: UserStatus.ACTIVE },
      });
      const { req, res, next } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuthForVerifyToken(req, res, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(req.auth).toMatchObject({
        sub: 'user-1',
        deviceId: 'device-1',
        role: 'user',
        sessionId: UUID_SESSION,
      });
    });

    it('returns 503 (retryable), not 401, when the DB lookup throws', async () => {
      hoisted.mockTokenRepoFindOne.mockRejectedValue(new Error('DB unavailable'));
      const { req, res, next, status, json } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuthForVerifyToken(req, res, next);
      expect(status).toHaveBeenCalledWith(503);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'SESSION_STORE_UNAVAILABLE' }),
      );
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('Authentik JWT path', () => {
    it('returns 503 (retryable) when Authentik keys cannot be fetched', async () => {
      hoisted.mockGetSigningKey.mockRejectedValue(new Error('JWKS unavailable'));
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForVerifyToken(req, res, next);
      expect(status).toHaveBeenCalledWith(503);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 when the JWT carries no preferred_username claim and no binding exists', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      const { req, res, next, status } = makeReqRes(`Bearer ${NO_CLAIM_JWT}`);
      await requireAuthForVerifyToken(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
      expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
    });

    it('returns 503 and handles a non-Error rejection from the session lookup gracefully', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockResolveAccessTokenSession.mockRejectedValueOnce('redis exploded');
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForVerifyToken(req, res, next);
      expect(status).toHaveBeenCalledWith(503);
      expect(next).not.toHaveBeenCalled();
      expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
    });

    it('returns 401 when no local user matches the JWT preferred_username', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockUserRepoFindOne.mockResolvedValue(null);
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForVerifyToken(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('calls next() and attaches auth for a valid Authentik JWT', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockUserRepoFindOne.mockResolvedValue({
        id: 'user-1',
        phoneNumber: '+15551234567',
        role: 'user',
      });
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: 'session-1',
        deviceId: 'device-1',
      });
      const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForVerifyToken(req, res, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(req.auth).toMatchObject({
        sub: 'user-1',
        role: 'user',
        sessionId: 'session-1',
        deviceId: 'device-1',
      });
    });

    it('returns 401 when JWT is valid but no active session exists', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockUserRepoFindOne.mockResolvedValue({
        id: 'user-1',
        phoneNumber: '+15551234567',
        role: 'user',
      });
      hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForVerifyToken(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('bound/revoked access tokens', () => {
    beforeEach(() => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
    });

    it('returns 401 for a signature-valid JWT that was marked revoked (logout)', async () => {
      hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('revoked');

      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForVerifyToken(req, res, next);

      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
      expect(hoisted.mockTokenRepoFindOne).not.toHaveBeenCalled();
      expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
    });

    it('authenticates a bound JWT against exactly its own session', async () => {
      hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: 'bound-session-1',
        deviceId: 'device-9',
        user: { id: 'user-1', role: 'user', userStatus: UserStatus.ACTIVE },
      });

      const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForVerifyToken(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(req.auth).toMatchObject({
        sub: 'user-1',
        deviceId: 'device-9',
        sessionId: 'bound-session-1',
      });
      expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
    });

    it('returns "user not complete profile" for a bound session whose user is suspended', async () => {
      hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: 'bound-session-1',
        deviceId: 'device-9',
        user: { id: 'user-1', role: 'user', userStatus: UserStatus.SUSPENDED },
      });

      const { req, res, next, status, json } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForVerifyToken(req, res, next);

      expect(status).toHaveBeenCalledWith(401);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'user not complete profile' }),
      );
      expect(next).not.toHaveBeenCalled();
    });

    it('falls back to the legacy preferred_username path when no binding exists', async () => {
      hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce(null);
      hoisted.mockUserRepoFindOne.mockResolvedValue({
        id: 'user-1',
        phoneNumber: '+15551234567',
        role: 'user',
        userStatus: UserStatus.ACTIVE,
      });
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: 'legacy-session-1',
        deviceId: 'device-1',
        user: { id: 'user-1' },
      });

      const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForVerifyToken(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(hoisted.mockUserRepoFindOne).toHaveBeenCalled();
      expect(req.auth).toMatchObject({ sub: 'user-1', sessionId: 'legacy-session-1' });
    });
  });
});

// ── req.authUser ─────────────────────────────────────────────────────────────
// Every guard hands the user row it loaded to the controller, so the
// gateway's per-request verify-token / profile calls don't fetch it twice.

describe.each([
  ['requireAuthForSetup', requireAuthForSetup],
  ['requireAuth', requireAuth],
  ['requireAuthForVerifyToken', requireAuthForVerifyToken],
])('%s exposes the loaded user as req.authUser', (_name, middleware) => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
  });

  it('on the UUID session path', async () => {
    const user = { id: 'user-1', role: 'user', userStatus: UserStatus.ACTIVE };
    hoisted.mockTokenRepoFindOne.mockResolvedValue({
      id: UUID_SESSION,
      deviceId: 'device-1',
      user,
    });
    const { req, res, next } = makeReqRes(`Bearer ${UUID_SESSION}`);

    await middleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.authUser).toBe(user);
    // One find(), not findOne(): LIMIT plus a join costs TypeORM two queries.
    expect(hoisted.mockTokenRepoFind).toHaveBeenCalledTimes(1);
  });

  it('on the bound access-token path', async () => {
    const user = { id: 'user-1', role: 'user', userStatus: UserStatus.ACTIVE };
    hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
    hoisted.mockTokenRepoFindOne.mockResolvedValue({
      id: 'bound-session-1',
      deviceId: 'device-1',
      user,
    });
    const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);

    await middleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.authUser).toBe(user);
    // One find(), not findOne(): LIMIT plus a join costs TypeORM two queries.
    expect(hoisted.mockTokenRepoFind).toHaveBeenCalledTimes(1);
  });

  it('on the legacy unbound-token path', async () => {
    const user = { id: 'user-1', phoneNumber: '+15551234567', role: 'user' };
    hoisted.mockUserRepoFindOne.mockResolvedValue(user);
    hoisted.mockTokenRepoFindOne.mockResolvedValue({ id: 'session-1', deviceId: 'device-1' });
    const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);

    await middleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.authUser).toBe(user);
  });
});

// ── Session store failures ───────────────────────────────────────────────────
// Once the token itself is proven valid, failing to read its session is the
// server's problem, not the caller's: 503, so the gateways and the app retry
// instead of logging the user out (a 401 made every database or Redis hiccup
// look like a bad token). A Redis that cannot answer never sends the token to
// the legacy fallback, which picks whichever of the user's sessions changed
// last and would let a revoked token back in.

describe.each([
  ['requireAuthForSetup', requireAuthForSetup],
  ['requireAuth', requireAuth],
  ['requireAuthForVerifyToken', requireAuthForVerifyToken],
])('%s when the session store cannot be read', (name, middleware) => {
  const LEGACY_USER = { id: 'user-1', phoneNumber: '+15551234567', role: 'user' };

  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
  });

  async function expectSessionStoreUnavailable(authHeader: string) {
    const { req, res, next, status, json } = makeReqRes(authHeader);
    await middleware(req, res, next);
    expect(status).toHaveBeenCalledWith(503);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'failure',
        code: 'SESSION_STORE_UNAVAILABLE',
        message: 'Unable to verify session, please try again',
      }),
    );
    expect(next).not.toHaveBeenCalled();
    expect(req.auth).toBeUndefined();
  }

  it('answers 503 when Redis cannot say whether the token is bound — no legacy fallback', async () => {
    hoisted.mockResolveAccessTokenSession.mockRejectedValueOnce(
      new SessionStoreUnavailableError(new Error('redis timeout')),
    );

    await expectSessionStoreUnavailable(`Bearer ${FAKE_JWT}`);

    expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
    expect(hoisted.mockTokenRepoFindOne).not.toHaveBeenCalled();
  });

  it('answers 503 when the bound session lookup throws', async () => {
    hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
    hoisted.mockTokenRepoFind.mockRejectedValueOnce(new Error('Connection terminated unexpectedly'));

    await expectSessionStoreUnavailable(`Bearer ${FAKE_JWT}`);
  });

  it('answers 503 when the legacy user lookup throws', async () => {
    hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce(null);
    hoisted.mockUserRepoFindOne.mockRejectedValueOnce(new Error('Connection terminated unexpectedly'));

    await expectSessionStoreUnavailable(`Bearer ${FAKE_JWT}`);
  });

  it('answers 503 when the legacy session lookup throws', async () => {
    hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce(null);
    hoisted.mockUserRepoFindOne.mockResolvedValueOnce(LEGACY_USER);
    hoisted.mockTokenRepoFindOne.mockRejectedValueOnce(new Error('Connection terminated unexpectedly'));

    await expectSessionStoreUnavailable(`Bearer ${FAKE_JWT}`);
  });

  it('logs the cause as a session lookup failure, never as a bad JWT, and never the token', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      hoisted.mockResolveAccessTokenSession.mockRejectedValueOnce(
        new SessionStoreUnavailableError(new Error('redis timeout')),
      );
      const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);

      await middleware(req, res, next);

      expect(errorSpy).toHaveBeenCalledWith(
        `[${name}] session lookup failed:`,
        'Session store unavailable: redis timeout',
      );
      const logged = JSON.stringify(errorSpy.mock.calls);
      expect(logged).not.toContain('JWT verification failed');
      expect(logged).not.toContain(FAKE_JWT);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('still answers 401 for a token that fails verification, without reading the session store', async () => {
    hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => 'wrong-secret' });
    const { req, res, next, status, json } = makeReqRes(`Bearer ${FAKE_JWT}`);

    await middleware(req, res, next);

    expect(status).toHaveBeenCalledWith(401);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'INVALID_TOKEN' }));
    expect(next).not.toHaveBeenCalled();
    expect(hoisted.mockResolveAccessTokenSession).not.toHaveBeenCalled();
  });

  it('never lets the legacy fallback pick a logged-out session', async () => {
    hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce(null);
    hoisted.mockUserRepoFindOne.mockResolvedValueOnce(LEGACY_USER);
    hoisted.mockTokenRepoFindOne.mockResolvedValueOnce({ id: 'session-1', deviceId: 'device-1' });
    const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);

    await middleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    const { where } = hoisted.mockTokenRepoFindOne.mock.calls[0][0] as {
      where: Record<string, unknown>;
    };
    expect(where).toMatchObject({ userId: 'user-1', isLogout: false });
    expect(where.expiresAt).toBeDefined();
  });
});

// ── JWT verification failures ────────────────────────────────────────────────
// Only the verification step decides 401 (or 503 for Authentik's keys), and
// it copes with a rejection that is not an Error.

describe.each([
  ['requireAuthForSetup', requireAuthForSetup],
  ['requireAuth', requireAuth],
  ['requireAuthForVerifyToken', requireAuthForVerifyToken],
])('%s when JWT verification itself fails', (name, middleware) => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 401 and handles a non-Error rejection from the JWT path gracefully', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      hoisted.mockVerifyAuthentikJwt.mockRejectedValueOnce('jwt exploded');
      const { req, res, next, status, json } = makeReqRes(`Bearer ${FAKE_JWT}`);

      await middleware(req, res, next);

      expect(status).toHaveBeenCalledWith(401);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'INVALID_TOKEN' }));
      expect(next).not.toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalledWith(`[${name}] JWT verification failed:`, 'jwt exploded');
      expect(hoisted.mockResolveAccessTokenSession).not.toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });
});
