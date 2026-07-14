import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const hoisted = vi.hoisted(() => ({
  mockRefreshSession: vi.fn(),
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
      logout: vi.fn(),
      buildOAuthUrl: vi.fn(),
      handleOAuthCallback: vi.fn(),
    };
  }),
}));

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
}));

import { UserLoginController } from '../../src/controller/userLoginController';

function makeRes() {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  return { res: { status } as unknown as Response, status, json };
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
      accessTokenExpiresAt: '2026-07-11 07:00:00 UTC',
      refreshToken: 'owner-session-id',
      refreshTokenExpiresAt: '2026-08-11 07:00:00 UTC',
    });

    const controller = new UserLoginController();
    const req = {
      body: { refreshToken: 'attacker-uuid' }, // body is now ignored
      auth: { sessionId: 'owner-session-id', sub: 'user-1', role: 'user', deviceId: 'dev-1' },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.refreshSession(req, res);

    // Must call with sessionId from the authenticated caller, not the body value
    expect(hoisted.mockRefreshSession).toHaveBeenCalledWith('owner-session-id');
    expect(hoisted.mockRefreshSession).not.toHaveBeenCalledWith('attacker-uuid');
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'TOKEN_REFRESH_SUCCESS' }),
    );
  });
});
