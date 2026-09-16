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

  return {
    mockTokenRepoFindOne: vi.fn(),
    mockGetSigningKey: vi.fn(),
    // Default: no binding. A token with no Redis binding is perfectly valid
    // under the resource-server model — it simply carries no session.
    mockResolveAccessTokenSession: vi.fn(async (): Promise<string | null> => null),
    mockResolveFromAccessToken: vi.fn(),
    mockIsProfileAndVehicleVerified: vi.fn(async () => true),
  };
});

vi.mock('../../src/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/utils')>()),
  resolveAccessTokenSession: hoisted.mockResolveAccessTokenSession,
}));

vi.mock('../../src/services', () => ({
  UserIdentityService: class {
    resolveFromAccessToken = hoisted.mockResolveFromAccessToken;
  },
  UserService: class {
    isProfileAndVehicleVerified = hoisted.mockIsProfileAndVehicleVerified;
  },
}));

vi.mock('../../src/config/postgresqlConfigs', () => ({
  AppDataSource: {
    getRepository: vi.fn(() => ({ findOne: hoisted.mockTokenRepoFindOne })),
  },
}));

vi.mock('jwks-rsa', () => ({
  default: vi.fn(() => ({ getSigningKey: hoisted.mockGetSigningKey })),
}));

import {
  requireAuth,
  requireAuthForSetup,
  requireAuthForVerifyToken,
} from '../../src/middleware/userMiddleware';
import { AuthError } from '../../src/utils';
import { UserStatus } from '../../src/enum';

// The JWKS mock returns this string as the "public key". Test JWTs are signed
// with the same string so jwt.verify passes natively — no need to mock it.
const JWKS_TEST_SECRET = 'test-jwks-signing-secret';
const ISSUER = 'https://authentik.example.com/application/o/autofik/';
const AUDIENCE = 'test-client-id';

function sign(payload: Record<string, unknown>): string {
  return jwt.sign(payload, JWKS_TEST_SECRET, {
    algorithm: 'HS256',
    issuer: ISSUER,
    audience: AUDIENCE,
  });
}

/** What Authentik mints for an API client: a `sub`, and a `scope`. */
const ACCESS_JWT = sign({
  sub: 'ak-sub-1',
  preferred_username: '15551234567',
  scope: 'openid profile',
});

/** Same signature and audience, but an id_token: it carries a `nonce`. */
const ID_JWT = sign({ sub: 'ak-sub-1', nonce: 'n-1', scope: 'openid profile' });

/** Structurally fine, but nothing marks it as an access token. */
const NO_SCOPE_JWT = sign({ sub: 'ak-sub-1', preferred_username: '15551234567' });

const ACTIVE_USER = { id: 'user-1', role: 'user', userStatus: UserStatus.ACTIVE };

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

/** The `code` the middleware answered with, for telling 403s apart. */
function failureCode(json: ReturnType<typeof vi.fn>): string | undefined {
  return (json.mock.calls[0]?.[0] as { code?: string } | undefined)?.code;
}

const GUARDS = [
  { name: 'requireAuthForSetup', guard: requireAuthForSetup, requiresOnboarding: false },
  { name: 'requireAuth', guard: requireAuth, requiresOnboarding: true },
  {
    name: 'requireAuthForVerifyToken',
    guard: requireAuthForVerifyToken,
    requiresOnboarding: false,
  },
] as const;

describe.each(GUARDS)('$name', ({ guard, requiresOnboarding }) => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockResolveAccessTokenSession.mockResolvedValue(null);
    hoisted.mockResolveFromAccessToken.mockResolvedValue({ user: ACTIVE_USER, created: false });
    hoisted.mockIsProfileAndVehicleVerified.mockResolvedValue(true);
    hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
  });

  it('returns 401 when the Authorization header is missing', async () => {
    const { req, res, next, status } = makeReqRes();
    await guard(req, res, next);
    expect(status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  // ── the resource-server path ──────────────────────────────────────────────

  describe('Authentik access token', () => {
    it('calls next() and attaches the resolved user', async () => {
      const { req, res, next } = makeReqRes(`Bearer ${ACCESS_JWT}`);
      await guard(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(req.auth).toMatchObject({ sub: 'user-1', role: 'user' });
    });

    it('authenticates with no session of any kind — no handover needed', async () => {
      const { req, res, next } = makeReqRes(`Bearer ${ACCESS_JWT}`);
      await guard(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      // Neither a session row nor a Redis binding took part in the decision.
      expect(hoisted.mockTokenRepoFindOne).not.toHaveBeenCalled();
      expect(req.auth?.sessionId).toBeUndefined();
    });

    it('passes the verified claims to identity resolution, never the raw token', async () => {
      const { req, res, next } = makeReqRes(`Bearer ${ACCESS_JWT}`);
      await guard(req, res, next);

      const [claims] = hoisted.mockResolveFromAccessToken.mock.calls[0];
      expect(claims).toMatchObject({ sub: 'ak-sub-1', iss: ISSUER });
    });

    it('forwards the service-code header so the user row records its caller', async () => {
      const { req, res, next } = makeReqRes(`Bearer ${ACCESS_JWT}`);
      (req.headers as Record<string, string>)['service-code'] = ' customer-app ';
      await guard(req, res, next);

      expect(hoisted.mockResolveFromAccessToken).toHaveBeenCalledWith(expect.any(Object), {
        serviceCode: 'customer-app',
      });
    });

    it('attaches the session id when the token is still bound to one', async () => {
      hoisted.mockResolveAccessTokenSession.mockResolvedValue('bound-session-1');

      const { req, res, next } = makeReqRes(`Bearer ${ACCESS_JWT}`);
      await guard(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(req.auth?.sessionId).toBe('bound-session-1');
    });

    it('returns 401 for a token marked revoked at logout', async () => {
      hoisted.mockResolveAccessTokenSession.mockResolvedValue('revoked');

      const { req, res, next, status } = makeReqRes(`Bearer ${ACCESS_JWT}`);
      await guard(req, res, next);

      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
      expect(hoisted.mockResolveFromAccessToken).not.toHaveBeenCalled();
    });

    it('still authenticates when the revocation lookup itself fails', async () => {
      // Redis being unreachable must not lock every customer out; the binding
      // only ever adds revocation, it is not what grants access.
      hoisted.mockResolveAccessTokenSession.mockRejectedValue(new Error('redis down'));

      const { req, res, next } = makeReqRes(`Bearer ${ACCESS_JWT}`);
      await guard(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
    });

    it('returns 401 when JWKS key retrieval fails', async () => {
      hoisted.mockGetSigningKey.mockRejectedValue(new Error('JWKS unavailable'));

      const { req, res, next, status } = makeReqRes(`Bearer ${ACCESS_JWT}`);
      await guard(req, res, next);

      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 when the signature does not verify', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => 'wrong-secret' });

      const { req, res, next, status } = makeReqRes(`Bearer ${ACCESS_JWT}`);
      await guard(req, res, next);

      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 for an expired token', async () => {
      const expired = jwt.sign(
        { sub: 'ak-sub-1', scope: 'openid', exp: Math.floor(Date.now() / 1000) - 60 },
        JWKS_TEST_SECRET,
        { algorithm: 'HS256', issuer: ISSUER, audience: AUDIENCE },
      );

      const { req, res, next, status } = makeReqRes(`Bearer ${expired}`);
      await guard(req, res, next);

      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 for a token minted for a different audience', async () => {
      const foreign = jwt.sign({ sub: 'ak-sub-1', scope: 'openid' }, JWKS_TEST_SECRET, {
        algorithm: 'HS256',
        issuer: ISSUER,
        audience: 'some-other-client',
      });

      const { req, res, next, status } = makeReqRes(`Bearer ${foreign}`);
      await guard(req, res, next);

      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 for a token from a different issuer', async () => {
      const foreign = jwt.sign({ sub: 'ak-sub-1', scope: 'openid' }, JWKS_TEST_SECRET, {
        algorithm: 'HS256',
        issuer: 'https://evil.example.com/application/o/autofik/',
        audience: AUDIENCE,
      });

      const { req, res, next, status } = makeReqRes(`Bearer ${foreign}`);
      await guard(req, res, next);

      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('refuses an id_token even though it verifies identically', async () => {
      const { req, res, next, status } = makeReqRes(`Bearer ${ID_JWT}`);
      await guard(req, res, next);

      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
      expect(hoisted.mockResolveFromAccessToken).not.toHaveBeenCalled();
    });

    it('refuses a token carrying no scope claim', async () => {
      const { req, res, next, status } = makeReqRes(`Bearer ${NO_SCOPE_JWT}`);
      await guard(req, res, next);

      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 when the token identifies nobody resolvable', async () => {
      hoisted.mockResolveFromAccessToken.mockRejectedValue(
        new AuthError('INVALID_TOKEN', 401, 'Access token carries no subject'),
      );

      const { req, res, next, status } = makeReqRes(`Bearer ${ACCESS_JWT}`);
      await guard(req, res, next);

      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 403, not 401, for a suspended account', async () => {
      hoisted.mockResolveFromAccessToken.mockRejectedValue(
        new AuthError('ACCOUNT_SUSPENDED', 403, 'This account has been suspended'),
      );

      const { req, res, next, status, json } = makeReqRes(`Bearer ${ACCESS_JWT}`);
      await guard(req, res, next);

      expect(status).toHaveBeenCalledWith(403);
      expect(failureCode(json)).toBe('ACCOUNT_SUSPENDED');
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 when identity resolution fails unexpectedly', async () => {
      hoisted.mockResolveFromAccessToken.mockRejectedValue(new Error('DB unavailable'));

      const { req, res, next, status } = makeReqRes(`Bearer ${ACCESS_JWT}`);
      await guard(req, res, next);

      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it(
      requiresOnboarding
        ? 'returns 403 for a customer who has not finished onboarding'
        : 'lets a customer who has not finished onboarding through',
      async () => {
        hoisted.mockIsProfileAndVehicleVerified.mockResolvedValue(false);

        const { req, res, next, status, json } = makeReqRes(`Bearer ${ACCESS_JWT}`);
        await guard(req, res, next);

        if (requiresOnboarding) {
          expect(status).toHaveBeenCalledWith(403);
          expect(failureCode(json)).toBe('ONBOARDING_INCOMPLETE');
          expect(next).not.toHaveBeenCalled();
        } else {
          expect(next).toHaveBeenCalledTimes(1);
          expect(hoisted.mockIsProfileAndVehicleVerified).not.toHaveBeenCalled();
        }
      },
    );
  });

  // ── the legacy opaque-session path, kept for installed builds ─────────────

  describe('legacy session UUID bearer', () => {
    it('returns 401 when the session is not found', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue(null);

      const { req, res, next, status } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await guard(req, res, next);

      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('calls next() and attaches auth for a live session', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: UUID_SESSION,
        deviceId: 'device-1',
        user: ACTIVE_USER,
      });

      const { req, res, next } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await guard(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(req.auth).toMatchObject({
        sub: 'user-1',
        deviceId: 'device-1',
        role: 'user',
        sessionId: UUID_SESSION,
      });
      // The token path must not run for an opaque bearer.
      expect(hoisted.mockResolveFromAccessToken).not.toHaveBeenCalled();
    });

    it('returns 403 for a suspended user', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: UUID_SESSION,
        deviceId: 'device-1',
        user: { ...ACTIVE_USER, userStatus: UserStatus.SUSPENDED },
      });

      const { req, res, next, status, json } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await guard(req, res, next);

      expect(status).toHaveBeenCalledWith(403);
      expect(failureCode(json)).toBe('ACCOUNT_SUSPENDED');
      expect(next).not.toHaveBeenCalled();
    });

    it(
      requiresOnboarding
        ? 'filters the session by SUCCESS status'
        : 'does not filter the session by status',
      async () => {
        hoisted.mockTokenRepoFindOne.mockResolvedValue(null);

        const { req, res, next } = makeReqRes(`Bearer ${UUID_SESSION}`);
        await guard(req, res, next);

        const callArg = hoisted.mockTokenRepoFindOne.mock.calls[0][0] as Record<string, unknown>;
        const where = callArg.where as Record<string, unknown>;
        expect(where.id).toBe(UUID_SESSION);
        expect(where.expiresAt).toBeDefined();
        if (requiresOnboarding) {
          expect(where.status).toBe('success');
        } else {
          expect(where.status).toBeUndefined();
        }
      },
    );

    it('returns 401 when the lookup throws', async () => {
      hoisted.mockTokenRepoFindOne.mockRejectedValue(new Error('DB unavailable'));

      const { req, res, next, status } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await guard(req, res, next);

      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });
  });
});
