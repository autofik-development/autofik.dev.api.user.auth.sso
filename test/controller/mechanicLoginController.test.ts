import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const hoisted = vi.hoisted(() => ({
  mockRequestOtp: vi.fn(async () => ({ requestId: 'req-1' })),
  mockRequestSmsOtp: vi.fn(async () => ({ requestId: 'req-1' })),
  mockVerifyOtp: vi.fn(async () => ({ status: 'success', state: 'verified' })),
  mockVerifySmsOtp: vi.fn(async () => ({ status: 'success', state: 'verified' })),
  mockResendOtpViaTelegram: vi.fn(async () => ({ requestId: 'req-1' })),
  mockResendOtpViaSms: vi.fn(async () => ({ requestId: 'req-1' })),
  mockRefreshSession: vi.fn(async () => ({
    status: 'success',
    state: 'refresh',
    accessToken: 'new-jwt',
    accessTokenExpiresAt: '2026-08-11 14:00:00',
    refreshToken: 'session-id',
    refreshTokenExpiresAt: '2026-09-11 14:00:00',
  })),
  mockLogout: vi.fn(async () => undefined),
  mockLogoutAllDevices: vi.fn(async () => undefined),
  mockHandleBackchannelLogout: vi.fn(async () => undefined),
  mockVerifyGarageCode: vi.fn(async () => ({ verified: true })),
  mockBuildOAuthUrl: vi.fn(async () => 'https://auth.example.com'),
  mockHandleOAuthCallback: vi.fn(async () => ({ accessToken: 'jwt', refreshToken: 'rt' })),
  mockVerifyLogoutToken: vi.fn(async (): Promise<Record<string, unknown>> => ({})),
}));

vi.mock('../../src/services/mechanicAuthService', () => ({
  MechanicAuthService: vi.fn().mockImplementation(function () {
    return {
      requestOtp: hoisted.mockRequestOtp,
      requestSmsOtp: hoisted.mockRequestSmsOtp,
      verifyOtp: hoisted.mockVerifyOtp,
      verifySmsOtp: hoisted.mockVerifySmsOtp,
      resendOtpViaTelegram: hoisted.mockResendOtpViaTelegram,
      resendOtpViaSms: hoisted.mockResendOtpViaSms,
      refreshSession: hoisted.mockRefreshSession,
      logout: hoisted.mockLogout,
      logoutAllDevices: hoisted.mockLogoutAllDevices,
      handleBackchannelLogout: hoisted.mockHandleBackchannelLogout,
      buildOAuthUrl: hoisted.mockBuildOAuthUrl,
      handleOAuthCallback: hoisted.mockHandleOAuthCallback,
      verifyGarageCode: hoisted.mockVerifyGarageCode,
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
    INVALID_TOKEN: { message: 'Invalid or expired token', code: 'INVALID_TOKEN' },
    INVALID_GARAGE_CODE: { message: 'Invalid garage code', code: 'INVALID_GARAGE_CODE' },
  },
  ApiResponse: {
    success: vi.fn((res: Response, data: unknown, _msg: string, code: string) =>
      res.status(200).json({ status: 'success', code, data }),
    ),
    failure: vi.fn((res: Response, message: string, code: string, status: number) =>
      res.status(status).json({ status: 'failure', message, code }),
    ),
    error: vi.fn((res: Response, message: string, code: string, status: number) =>
      res.status(status).json({ status: 'error', message, code }),
    ),
  },
  verifyLogoutToken: hoisted.mockVerifyLogoutToken,
}));

import { MechanicLoginController } from '../../src/controller/mechanicLoginController';

function makeRes() {
  const json = vi.fn();
  const end = vi.fn();
  const status = vi.fn(() => ({ json, end }));
  const set = vi.fn();
  const cookie = vi.fn();
  const clearCookie = vi.fn();
  return {
    res: { status, set, cookie, clearCookie, json, end } as unknown as Response,
    status,
    json,
    end,
    set,
    cookie,
    clearCookie,
  };
}

describe('MechanicLoginController', () => {
  beforeEach(() => vi.clearAllMocks());

  describe('requestTelegramOtp', () => {
    it('returns 400 when phone is missing', async () => {
      const controller = new MechanicLoginController();
      const req = { body: {} } as unknown as Request;
      const { res, status } = makeRes();

      await controller.requestTelegramOtp(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockRequestOtp).not.toHaveBeenCalled();
    });

    it('calls authService.requestOtp and returns success', async () => {
      hoisted.mockRequestOtp.mockResolvedValue({ requestId: 'req-1' });

      const controller = new MechanicLoginController();
      const req = { body: { phone: '+855123456789' } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.requestTelegramOtp(req, res);

      expect(hoisted.mockRequestOtp).toHaveBeenCalledWith('+855123456789', undefined);
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'REQUEST_OTP_SUCCESS' }),
      );
    });
  });

  describe('requestSmsOtp', () => {
    it('returns 400 when phone is missing', async () => {
      const controller = new MechanicLoginController();
      const req = { body: {} } as unknown as Request;
      const { res, status } = makeRes();

      await controller.requestSmsOtp(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockRequestSmsOtp).not.toHaveBeenCalled();
    });

    it('calls authService.requestSmsOtp and returns success', async () => {
      hoisted.mockRequestSmsOtp.mockResolvedValue({ requestId: 'req-1' });

      const controller = new MechanicLoginController();
      const req = { body: { phone: '+855123456789' } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.requestSmsOtp(req, res);

      expect(hoisted.mockRequestSmsOtp).toHaveBeenCalledWith('+855123456789', undefined);
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'REQUEST_SMS_OTP_SUCCESS' }),
      );
    });
  });

  describe('verifyTelegramOtp', () => {
    it('returns 400 when code is missing', async () => {
      const controller = new MechanicLoginController();
      const req = { body: { phone: '+855123456789' } } as unknown as Request;
      const { res, status } = makeRes();

      await controller.verifyTelegramOtp(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockVerifyOtp).not.toHaveBeenCalled();
    });

    it('returns 400 when neither phone nor requestId is provided', async () => {
      const controller = new MechanicLoginController();
      const req = { body: { code: '123456' } } as unknown as Request;
      const { res, status } = makeRes();

      await controller.verifyTelegramOtp(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockVerifyOtp).not.toHaveBeenCalled();
    });

    it('calls verifyOtp with phone and code', async () => {
      hoisted.mockVerifyOtp.mockResolvedValue({ status: 'success', state: 'verified' });

      const controller = new MechanicLoginController();
      const req = {
        body: { phone: '+855123456789', code: '123456' },
        ip: '127.0.0.1',
        get: vi.fn(() => undefined),
        headers: {},
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.verifyTelegramOtp(req, res);

      expect(hoisted.mockVerifyOtp).toHaveBeenCalledWith(
        expect.objectContaining({
          phone: '+855123456789',
          code: '123456',
        }),
      );
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'OTP_VERIFY_SUCCESS' }),
      );
    });
  });

  describe('verifySmsOtp', () => {
    it('returns 400 when code is missing', async () => {
      const controller = new MechanicLoginController();
      const req = { body: { phone: '+855123456789' } } as unknown as Request;
      const { res, status } = makeRes();

      await controller.verifySmsOtp(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockVerifySmsOtp).not.toHaveBeenCalled();
    });

    it('calls verifySmsOtp with phone and code', async () => {
      hoisted.mockVerifySmsOtp.mockResolvedValue({ status: 'success', state: 'verified' });

      const controller = new MechanicLoginController();
      const req = {
        body: { phone: '+855123456789', code: '123456' },
        ip: '127.0.0.1',
        get: vi.fn(() => undefined),
        headers: {},
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.verifySmsOtp(req, res);

      expect(hoisted.mockVerifySmsOtp).toHaveBeenCalledWith(
        expect.objectContaining({
          phone: '+855123456789',
          code: '123456',
        }),
      );
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'SMS_OTP_VERIFY_SUCCESS' }),
      );
    });
  });

  describe('resendTelegramOtp', () => {
    it('returns 400 when phone is missing', async () => {
      const controller = new MechanicLoginController();
      const req = { body: {} } as unknown as Request;
      const { res, status } = makeRes();

      await controller.resendTelegramOtp(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockResendOtpViaTelegram).not.toHaveBeenCalled();
    });

    it('calls resendOtpViaTelegram and returns success', async () => {
      hoisted.mockResendOtpViaTelegram.mockResolvedValue({ requestId: 'req-1' });

      const controller = new MechanicLoginController();
      const req = { body: { phone: '+855123456789' } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.resendTelegramOtp(req, res);

      expect(hoisted.mockResendOtpViaTelegram).toHaveBeenCalledWith('+855123456789');
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'RESEND_OTP_SUCCESS' }),
      );
    });
  });

  describe('resendSmsOtp', () => {
    it('returns 400 when phone is missing', async () => {
      const controller = new MechanicLoginController();
      const req = { body: {} } as unknown as Request;
      const { res, status } = makeRes();

      await controller.resendSmsOtp(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockResendOtpViaSms).not.toHaveBeenCalled();
    });

    it('calls resendOtpViaSms and returns success', async () => {
      hoisted.mockResendOtpViaSms.mockResolvedValue({ requestId: 'req-1' });

      const controller = new MechanicLoginController();
      const req = { body: { phone: '+855123456789' } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.resendSmsOtp(req, res);

      expect(hoisted.mockResendOtpViaSms).toHaveBeenCalledWith('+855123456789', undefined);
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'RESEND_SMS_OTP_SUCCESS' }),
      );
    });
  });

  describe('verifyGarageCode', () => {
    it('returns 400 when garageCode is missing', async () => {
      const controller = new MechanicLoginController();
      const req = { body: {} } as unknown as Request;
      const { res, status } = makeRes();

      await controller.verifyGarageCode(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockVerifyGarageCode).not.toHaveBeenCalled();
    });

    it('calls verifyGarageCode and returns success', async () => {
      hoisted.mockVerifyGarageCode.mockResolvedValue({ verified: true });

      const controller = new MechanicLoginController();
      const req = { body: { garageCode: 'GARAGE-123' } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.verifyGarageCode(req, res);

      expect(hoisted.mockVerifyGarageCode).toHaveBeenCalledWith('GARAGE-123');
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'GARAGE_VERIFY_SUCCESS' }),
      );
    });
  });

  describe('authStart', () => {
    it('generates auth URL and sets cookie', async () => {
      hoisted.mockBuildOAuthUrl.mockResolvedValue('https://auth.example.com');

      const controller = new MechanicLoginController();
      const req = { query: {} } as unknown as Request;
      const { res, status, json, cookie } = makeRes();

      await controller.authStart(req, res);

      expect(hoisted.mockBuildOAuthUrl).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
      );
      expect(cookie).toHaveBeenCalledWith(
        'oauth_session',
        expect.any(String),
        expect.objectContaining({
          httpOnly: true,
          sameSite: 'lax',
          maxAge: 5 * 60 * 1000,
        }),
      );
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'OAUTH_START' }),
      );
    });
  });

  describe('authCallback', () => {
    it('returns 400 when error is present in query', async () => {
      const controller = new MechanicLoginController();
      const req = {
        query: { error: 'access_denied', error_description: 'User denied' },
        cookies: {},
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.authCallback(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockHandleOAuthCallback).not.toHaveBeenCalled();
    });

    it('returns 400 when code or state is missing', async () => {
      const controller = new MechanicLoginController();
      const req = {
        query: {},
        cookies: { oauth_session: 'cookie-token' },
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.authCallback(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockHandleOAuthCallback).not.toHaveBeenCalled();
    });

    it('clears cookie and calls handleOAuthCallback', async () => {
      hoisted.mockHandleOAuthCallback.mockResolvedValue({
        accessToken: 'jwt',
        refreshToken: 'rt',
      });

      const controller = new MechanicLoginController();
      const req = {
        query: { code: 'auth-code', state: 'state-123' },
        cookies: { oauth_session: 'cookie-token' },
        ip: '127.0.0.1',
        get: vi.fn(() => undefined),
        headers: {},
      } as unknown as Request;
      const { res, status, json, clearCookie } = makeRes();

      await controller.authCallback(req, res);

      expect(clearCookie).toHaveBeenCalledWith('oauth_session');
      expect(hoisted.mockHandleOAuthCallback).toHaveBeenCalledWith(
        'auth-code',
        'state-123',
        expect.objectContaining({
          cookieToken: 'cookie-token',
        }),
      );
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'OAUTH_LOGIN_SUCCESS' }),
      );
    });
  });

  describe('refreshSession', () => {
    it('returns 401 when req.auth is missing', async () => {
      const controller = new MechanicLoginController();
      const req = { body: {} } as unknown as Request;
      const { res, status } = makeRes();

      await controller.refreshSession(req, res);

      expect(status).toHaveBeenCalledWith(401);
      expect(hoisted.mockRefreshSession).not.toHaveBeenCalled();
    });

    it('uses req.auth.sessionId and ignores body refresh token', async () => {
      const controller = new MechanicLoginController();
      const req = {
        auth: { sessionId: 'session-1', sub: 'mech-1' },
        body: { accessToken: 'body-jwt' },
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.refreshSession(req, res);

      expect(hoisted.mockRefreshSession).toHaveBeenCalledWith('session-1', 'body-jwt');
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'TOKEN_REFRESH_SUCCESS' }),
      );
    });

    it('passes undefined accessToken when body value is not a string', async () => {
      const controller = new MechanicLoginController();
      const req = {
        auth: { sessionId: 'session-1', sub: 'mech-1' },
        body: { accessToken: { $ne: null } },
      } as unknown as Request;
      const { res } = makeRes();

      await controller.refreshSession(req, res);

      expect(hoisted.mockRefreshSession).toHaveBeenCalledWith('session-1', undefined);
    });
  });

  describe('logout', () => {
    it('returns 401 when req.auth is missing', async () => {
      const controller = new MechanicLoginController();
      const req = { body: {}, headers: {} } as unknown as Request;
      const { res, status } = makeRes();

      await controller.logout(req, res);

      expect(status).toHaveBeenCalledWith(401);
      expect(hoisted.mockLogout).not.toHaveBeenCalled();
    });

    it('passes sessionId, bearer token, and body accessToken', async () => {
      const controller = new MechanicLoginController();
      const req = {
        auth: { sessionId: 'session-1', sub: 'mech-1' },
        headers: { authorization: 'Bearer some.jwt.token' },
        body: { accessToken: 'body-jwt' },
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.logout(req, res);

      expect(hoisted.mockLogout).toHaveBeenCalledWith('session-1', 'some.jwt.token', 'body-jwt');
      expect(status).toHaveBeenCalledWith(200);
    });
  });

  describe('logoutAll', () => {
    it('delegates to logoutAllDevices with same argument shape', async () => {
      const controller = new MechanicLoginController();
      const req = {
        auth: { sessionId: 'session-1', sub: 'mech-1' },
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

  describe('backchannelLogout', () => {
    it('returns 400 when logout_token is missing', async () => {
      const controller = new MechanicLoginController();
      const req = { body: {}, headers: {} } as unknown as Request;
      const { res, status } = makeRes();

      await controller.backchannelLogout(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockVerifyLogoutToken).not.toHaveBeenCalled();
      expect(hoisted.mockHandleBackchannelLogout).not.toHaveBeenCalled();
    });

    it('returns 400 when logout_token verification fails', async () => {
      hoisted.mockVerifyLogoutToken.mockRejectedValue(new Error('bad signature'));
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const controller = new MechanicLoginController();
      const req = { body: { logout_token: 'tampered.jwt' }, headers: {} } as unknown as Request;
      const { res, status } = makeRes();

      await controller.backchannelLogout(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockHandleBackchannelLogout).not.toHaveBeenCalled();

      warnSpy.mockRestore();
    });

    it('calls handleBackchannelLogout with sub and returns 200', async () => {
      hoisted.mockVerifyLogoutToken.mockResolvedValue({ sub: 'hashed-sub-abc' });

      const controller = new MechanicLoginController();
      const req = { body: { logout_token: 'valid.jwt' }, headers: {} } as unknown as Request;
      const { res, status, end } = makeRes();

      await controller.backchannelLogout(req, res);

      expect(hoisted.mockVerifyLogoutToken).toHaveBeenCalledWith(
        'valid.jwt',
        process.env.AUTHENTIK_MECHANIC_FREELAND_CLIENT_ID,
        expect.stringContaining('/application/o/'),
      );
      expect(hoisted.mockHandleBackchannelLogout).toHaveBeenCalledWith({
        sub: 'hashed-sub-abc',
        sid: undefined,
      });
      expect(status).toHaveBeenCalledWith(200);
      expect(end).toHaveBeenCalled();
    });

    it('passes sid through for sid-only token', async () => {
      hoisted.mockVerifyLogoutToken.mockResolvedValue({ sid: 'some-sid' });

      const controller = new MechanicLoginController();
      const req = { body: { logout_token: 'valid.jwt' }, headers: {} } as unknown as Request;
      const { res, status, end } = makeRes();

      await controller.backchannelLogout(req, res);

      expect(hoisted.mockHandleBackchannelLogout).toHaveBeenCalledWith({
        sub: undefined,
        sid: 'some-sid',
      });
      expect(status).toHaveBeenCalledWith(200);
      expect(end).toHaveBeenCalled();
    });
  });
});
