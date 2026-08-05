import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const hoisted = vi.hoisted(() => ({
  mockRefreshSession: vi.fn(),
  mockLogout: vi.fn(async () => undefined),
  mockLogoutAllDevices: vi.fn(async () => undefined),
  mockHandleBackchannelLogout: vi.fn(async () => undefined),
  mockVerifyLogoutToken: vi.fn(async (): Promise<Record<string, unknown>> => ({})),
}));

vi.mock('../../src/services/userAuthService', () => ({
  UserAuthService: vi.fn().mockImplementation(function () {
    return {
      requestOtp: vi.fn(),
      requestSmsOtp: vi.fn(),
      verifyOtp: vi.fn(),
      verifySmsOtp: vi.fn(),
      resendOtpViaTelegram: vi.fn(),
      resendOtpViaSms: vi.fn(),
      refreshSession: hoisted.mockRefreshSession,
      logout: hoisted.mockLogout,
      logoutAllDevices: hoisted.mockLogoutAllDevices,
      handleBackchannelLogout: hoisted.mockHandleBackchannelLogout,
      buildOAuthUrl: vi.fn(),
      handleOAuthCallback: vi.fn(),
    };
  }),
}));

const TEST_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

vi.mock('../../src/utils', () => ({
  AuthError: class AuthError extends Error {
    constructor(public code: string, public statusCode: number, message: string) {
      super(message);
    }
  },
  ErrorCodeUtiles: {
    INVALID_TOKEN: { message: 'Invalid token', code: 'INVALID_TOKEN' },
  },
  ApiResponse: {
    success: vi.fn((res: Response, data: unknown, _msg: string, code: string) =>
      res.status(200).json({ code, data }),
    ),
    failure: vi.fn((res: Response, message: string, code: string, status: number) =>
      res.status(status).json({ status: 'failure', message, code }),
    ),
    error: vi.fn((res: Response, message: string, code: string, status: number) =>
      res.status(status).json({ status: 'error', message, code }),
    ),
  },
  UUID_RE: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  extractNonUuidBearer: vi.fn((req: Request) => {
    const raw = (req.headers.authorization?.match(/^Bearer (.+)$/i) ?? [])[1] ?? '';
    return raw && !TEST_UUID_RE.test(raw) ? raw : undefined;
  }),
  verifyLogoutToken: hoisted.mockVerifyLogoutToken,
}));

import { UserLoginController } from '../../src/controller/userLoginController';

function makeRes() {
  const json = vi.fn();
  const end = vi.fn();
  const status = vi.fn(() => ({ json, end }));
  const set = vi.fn();
  return { res: { status, set } as unknown as Response, status, json, end, set };
}

describe('UserLoginController.refreshSession — Vuln 1 fix', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns 401 when req.auth is missing (endpoint now requires requireAuth)', async () => {
    const controller = new UserLoginController();
    const req = { body: {}, auth: undefined } as unknown as Request;
    const { res, status } = makeRes();

    await controller.refreshSession(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(hoisted.mockRefreshSession).not.toHaveBeenCalled();
  });

  it('uses req.auth.sessionId — ignores any body field (Vuln 1 fix)', async () => {
    hoisted.mockRefreshSession.mockResolvedValue({
      status: 'success',
      state: 'refresh',
      accessToken: 'new-jwt',
      accessTokenExpiresAt: '2026-07-11 14:00:00',
      refreshToken: 'owner-session-id',
      refreshTokenExpiresAt: '2026-08-11 14:00:00',
    });

    const controller = new UserLoginController();
    const req = {
      body: { refreshToken: 'attacker-uuid' }, // body is now ignored
      auth: { sessionId: 'owner-session-id', sub: 'user-1', role: 'user', deviceId: 'dev-1' },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.refreshSession(req, res);

    // Must call with sessionId from the authenticated caller, not the body value.
    // The second argument is the optional access token to revoke upstream —
    // absent here, and it can never influence *which* session gets refreshed.
    expect(hoisted.mockRefreshSession).toHaveBeenCalledWith('owner-session-id', undefined);
    expect(hoisted.mockRefreshSession).not.toHaveBeenCalledWith('attacker-uuid');
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'TOKEN_REFRESH_SUCCESS' }),
    );
  });

  it('forwards body.accessToken for upstream revocation without letting it pick the session', async () => {
    hoisted.mockRefreshSession.mockResolvedValue({
      status: 'success',
      state: 'refresh',
      accessToken: 'new-jwt',
      accessTokenExpiresAt: '2026-07-11 14:00:00',
      refreshToken: 'owner-session-id',
      refreshTokenExpiresAt: '2026-08-11 14:00:00',
    });

    const controller = new UserLoginController();
    const req = {
      body: { accessToken: 'outgoing-jwt', refreshToken: 'attacker-uuid' },
      auth: { sessionId: 'owner-session-id', sub: 'user-1', role: 'user', deviceId: 'dev-1' },
    } as unknown as Request;
    const { res } = makeRes();

    await controller.refreshSession(req, res);

    // Session still comes from req.auth; the body only supplies the token value
    expect(hoisted.mockRefreshSession).toHaveBeenCalledWith('owner-session-id', 'outgoing-jwt');
  });

  it('ignores a non-string body.accessToken', async () => {
    hoisted.mockRefreshSession.mockResolvedValue({
      status: 'success',
      state: 'refresh',
      accessToken: 'new-jwt',
      accessTokenExpiresAt: '2026-07-11 14:00:00',
      refreshToken: 'owner-session-id',
      refreshTokenExpiresAt: '2026-08-11 14:00:00',
    });

    const controller = new UserLoginController();
    const req = {
      body: { accessToken: { $ne: null } },
      auth: { sessionId: 'owner-session-id', sub: 'user-1', role: 'user', deviceId: 'dev-1' },
    } as unknown as Request;
    const { res } = makeRes();

    await controller.refreshSession(req, res);

    expect(hoisted.mockRefreshSession).toHaveBeenCalledWith('owner-session-id', undefined);
  });
});

describe('UserLoginController.logout / logoutAll', () => {
  beforeEach(() => vi.clearAllMocks());

  const AUTH = { sessionId: 'session-1', sub: 'user-1', role: 'user', deviceId: 'dev-1' };

  it('logout returns 401 without req.auth and never calls the service', async () => {
    const controller = new UserLoginController();
    const req = { body: {}, headers: {} } as unknown as Request;
    const { res, status } = makeRes();

    await controller.logout(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(hoisted.mockLogout).not.toHaveBeenCalled();
  });

  it('logout passes sessionId, the JWT bearer, and the body accessToken to the service', async () => {
    const controller = new UserLoginController();
    const req = {
      auth: AUTH,
      headers: { authorization: 'Bearer some.jwt.token' },
      body: { accessToken: 'body-jwt' },
    } as unknown as Request;
    const { res, status } = makeRes();

    await controller.logout(req, res);

    expect(hoisted.mockLogout).toHaveBeenCalledWith('session-1', 'some.jwt.token', 'body-jwt');
    expect(status).toHaveBeenCalledWith(200);
  });

  it('logout passes undefined bearer when authenticated with the session UUID', async () => {
    const controller = new UserLoginController();
    const req = {
      auth: AUTH,
      headers: { authorization: 'Bearer 11111111-1111-1111-1111-111111111111' },
      body: {},
    } as unknown as Request;
    const { res } = makeRes();

    await controller.logout(req, res);

    expect(hoisted.mockLogout).toHaveBeenCalledWith('session-1', undefined, undefined);
  });

  it('logoutAll delegates to logoutAllDevices with the same argument shape', async () => {
    const controller = new UserLoginController();
    const req = {
      auth: AUTH,
      headers: { authorization: 'Bearer some.jwt.token' },
      body: {},
    } as unknown as Request;
    const { res, json } = makeRes();

    await controller.logoutAll(req, res);

    expect(hoisted.mockLogoutAllDevices).toHaveBeenCalledWith(
      'session-1',
      'some.jwt.token',
      undefined,
    );
    expect(hoisted.mockLogout).not.toHaveBeenCalled();
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'LOGOUT_ALL_SUCCESS' }));
  });
});

describe('UserLoginController.backchannelLogout', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns 400 when logout_token is missing', async () => {
    const controller = new UserLoginController();
    const req = { body: {}, headers: {} } as unknown as Request;
    const { res, status, set } = makeRes();

    await controller.backchannelLogout(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(set).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(hoisted.mockVerifyLogoutToken).not.toHaveBeenCalled();
    expect(hoisted.mockHandleBackchannelLogout).not.toHaveBeenCalled();
  });

  it('returns 400 when the logout_token fails verification', async () => {
    hoisted.mockVerifyLogoutToken.mockRejectedValue(new Error('bad signature'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const controller = new UserLoginController();
    const req = { body: { logout_token: 'tampered.jwt' }, headers: {} } as unknown as Request;
    const { res, status } = makeRes();

    await controller.backchannelLogout(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(hoisted.mockHandleBackchannelLogout).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it('revokes the user resolved from sub and returns 200 for a valid token', async () => {
    hoisted.mockVerifyLogoutToken.mockResolvedValue({ sub: 'hashed-sub-abc' });

    const controller = new UserLoginController();
    const req = { body: { logout_token: 'valid.jwt' }, headers: {} } as unknown as Request;
    const { res, status, end } = makeRes();

    await controller.backchannelLogout(req, res);

    expect(hoisted.mockVerifyLogoutToken).toHaveBeenCalledWith('valid.jwt');
    expect(hoisted.mockHandleBackchannelLogout).toHaveBeenCalledWith({
      sub: 'hashed-sub-abc',
      sid: undefined,
    });
    expect(status).toHaveBeenCalledWith(200);
    expect(end).toHaveBeenCalled();
  });

  it('passes the sid through for a sid-only token and returns 200', async () => {
    hoisted.mockVerifyLogoutToken.mockResolvedValue({ sid: 'some-sid' });

    const controller = new UserLoginController();
    const req = { body: { logout_token: 'valid.jwt' }, headers: {} } as unknown as Request;
    const { res, status } = makeRes();

    await controller.backchannelLogout(req, res);

    expect(hoisted.mockHandleBackchannelLogout).toHaveBeenCalledWith({
      sub: undefined,
      sid: 'some-sid',
    });
    expect(status).toHaveBeenCalledWith(200);
  });
});
