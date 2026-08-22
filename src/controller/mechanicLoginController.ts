import crypto from 'crypto';
import { Request, Response } from 'express';
import { MechanicAuthService, VerifyOtpParams, VerifyOtpResult } from '../services';
import { AuthError, ErrorCodeUtiles, ApiResponse, verifyLogoutToken } from '../utils';

export class MechanicLoginController {
  private authService: MechanicAuthService;

  constructor() {
    this.authService = new MechanicAuthService();

    this.authStart = this.authStart.bind(this);
    this.authCallback = this.authCallback.bind(this);
    this.requestTelegramOtp = this.requestTelegramOtp.bind(this);
    this.requestSmsOtp = this.requestSmsOtp.bind(this);
    this.verifySmsOtp = this.verifySmsOtp.bind(this);
    this.verifyTelegramOtp = this.verifyTelegramOtp.bind(this);
    this.resendTelegramOtp = this.resendTelegramOtp.bind(this);
    this.resendSmsOtp = this.resendSmsOtp.bind(this);
    this.refreshSession = this.refreshSession.bind(this);
    this.logout = this.logout.bind(this);
    this.logoutAll = this.logoutAll.bind(this);
    this.backchannelLogout = this.backchannelLogout.bind(this);
    this.verifyGarageCode = this.verifyGarageCode.bind(this);
  }

  private getClientInfo(req: Request) {
    return {
      ipAddress: req.ip || (req.headers['x-forwarded-for'] as string) || undefined,
      userAgent: req.get('user-agent') || undefined,
    };
  }

  private handleError(res: Response, err: unknown) {
    if (err instanceof AuthError) {
      return ApiResponse.failure(res, err.message, err.code, err.statusCode);
    }
    console.error(err);
    return ApiResponse.error(
      res,
      err instanceof Error ? err.message : 'Internal server error',
      'INTERNAL_SERVER_ERROR',
      500,
    );
  }

  private async handleOtpVerify(
    req: Request,
    res: Response,
    serviceFn: (params: VerifyOtpParams) => Promise<VerifyOtpResult>,
    successMsg: string,
    successCode: string,
  ) {
    try {
      const { phone, code, requestId, deviceId } = req.body || {};
      if (!code || (!phone && !requestId)) {
        return ApiResponse.failure(
          res,
          'code is required (phone or requestId)',
          'VALIDATION_ERROR',
          400,
        );
      }
      const { ipAddress, userAgent } = this.getClientInfo(req);
      const result = await serviceFn({
        phone: phone ? String(phone) : undefined,
        code: String(code),
        requestId: requestId ? String(requestId) : undefined,
        clientDeviceId: deviceId ? String(deviceId) : undefined,
        ipAddress,
        userAgent,
      });
      return ApiResponse.success(res, result, successMsg, successCode);
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async requestTelegramOtp(req: Request, res: Response) {
    try {
      const { phone, appHash } = req.body || {};
      if (!phone) {
        return ApiResponse.failure(res, 'phone is required', 'VALIDATION_ERROR', 400);
      }
      const result = await this.authService.requestOtp(
        String(phone),
        appHash ? String(appHash) : undefined,
      );
      return ApiResponse.success(
        res,
        result,
        'Mechanic OTP request sent successfully',
        'REQUEST_OTP_SUCCESS',
      );
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async requestSmsOtp(req: Request, res: Response) {
    try {
      const { phone, appHash } = req.body || {};
      if (!phone) {
        return ApiResponse.failure(res, 'phone is required', 'VALIDATION_ERROR', 400);
      }
      const result = await this.authService.requestSmsOtp(
        String(phone),
        appHash ? String(appHash) : undefined,
        res.locals?.lang,
      );
      return ApiResponse.success(
        res,
        result,
        'Mechanic SMS OTP request sent successfully',
        'REQUEST_SMS_OTP_SUCCESS',
      );
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async verifyTelegramOtp(req: Request, res: Response) {
    return this.handleOtpVerify(
      req,
      res,
      this.authService.verifyOtp.bind(this.authService),
      'Mechanic Telegram OTP verified successfully',
      'OTP_VERIFY_SUCCESS',
    );
  }

  async verifySmsOtp(req: Request, res: Response) {
    return this.handleOtpVerify(
      req,
      res,
      this.authService.verifySmsOtp.bind(this.authService),
      'Mechanic SMS OTP verified successfully',
      'SMS_OTP_VERIFY_SUCCESS',
    );
  }

  async resendTelegramOtp(req: Request, res: Response) {
    try {
      const { phone } = req.body || {};
      if (!phone) {
        return ApiResponse.failure(res, 'phone is required', 'VALIDATION_ERROR', 400);
      }
      const result = await this.authService.resendOtpViaTelegram(String(phone));
      return ApiResponse.success(
        res,
        result,
        'Mechanic Telegram OTP resent successfully',
        'RESEND_OTP_SUCCESS',
      );
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async resendSmsOtp(req: Request, res: Response) {
    try {
      const { phone, appHash } = req.body || {};
      if (!phone) {
        return ApiResponse.failure(res, 'phone is required', 'VALIDATION_ERROR', 400);
      }
      const result = await this.authService.resendOtpViaSms(
        String(phone),
        appHash ? String(appHash) : undefined,
        res.locals?.lang,
      );
      return ApiResponse.success(
        res,
        result,
        'Mechanic SMS OTP resent successfully',
        'RESEND_SMS_OTP_SUCCESS',
      );
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async verifyGarageCode(req: Request, res: Response) {
    try {
      const { garageCode } = req.body || {};
      if (!garageCode) {
        return ApiResponse.failure(res, 'garageCode is required', 'VALIDATION_ERROR', 400);
      }
      const result = await this.authService.verifyGarageCode(String(garageCode));
      return ApiResponse.success(
        res,
        result,
        'Garage verified successfully',
        'GARAGE_VERIFY_SUCCESS',
      );
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async authStart(req: Request, res: Response) {
    try {
      const { deviceId } = req.query;
      const cookieToken = crypto.randomUUID();
      const authUrl = await this.authService.buildOAuthUrl(
        (deviceId as string) || crypto.randomUUID(),
        cookieToken,
      );
      res.cookie('oauth_session', cookieToken, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: 5 * 60 * 1000,
      });
      return ApiResponse.success(res, { authUrl }, 'Authorization URL generated', 'OAUTH_START');
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async authCallback(req: Request, res: Response) {
    try {
      const { code, state, error, error_description } = req.query;
      if (error) {
        return ApiResponse.failure(res, String(error_description || error), 'OAUTH_DENIED', 400);
      }
      if (!code || !state) {
        return ApiResponse.failure(res, 'Missing code or state', 'VALIDATION_ERROR', 400);
      }
      const cookieToken = req.cookies?.oauth_session as string | undefined;
      res.clearCookie('oauth_session');
      const { ipAddress, userAgent } = this.getClientInfo(req);
      const result = await this.authService.handleOAuthCallback(String(code), String(state), {
        ipAddress,
        userAgent,
        cookieToken,
      });
      return ApiResponse.success(res, result, 'OAuth login successful', 'OAUTH_LOGIN_SUCCESS');
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async refreshSession(req: Request, res: Response) {
    try {
      const auth = req.auth;
      if (!auth) {
        return ApiResponse.failure(
          res,
          ErrorCodeUtiles.INVALID_TOKEN.message,
          ErrorCodeUtiles.INVALID_TOKEN.code,
          401,
        );
      }
      const { accessToken: bodyAccessToken } = req.body || {};
      const result = await this.authService.refreshSession(
        auth.sessionId,
        typeof bodyAccessToken === 'string' ? bodyAccessToken : undefined,
      );
      return ApiResponse.success(
        res,
        result,
        'Mechanic session refreshed successfully',
        'TOKEN_REFRESH_SUCCESS',
      );
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  private async handleLogoutRequest(
    req: Request,
    res: Response,
    doLogout: (sessionId: string, bearerToken?: string, bodyAccessToken?: string) => Promise<void>,
    successMsg: string,
    successCode: string,
  ) {
    try {
      const auth = req.auth;
      if (!auth) {
        return ApiResponse.failure(
          res,
          ErrorCodeUtiles.INVALID_TOKEN.message,
          ErrorCodeUtiles.INVALID_TOKEN.code,
          401,
        );
      }
      const bearerToken = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
      const { accessToken: bodyAccessToken } = req.body || {};
      await doLogout(
        auth.sessionId,
        bearerToken,
        typeof bodyAccessToken === 'string' ? bodyAccessToken : undefined,
      );
      return ApiResponse.success(res, { sessionId: auth.sessionId }, successMsg, successCode);
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async logout(req: Request, res: Response) {
    return this.handleLogoutRequest(
      req,
      res,
      (sessionId, bearer, bodyToken) => this.authService.logout(sessionId, bearer, bodyToken),
      'Mechanic logged out successfully',
      'LOGOUT_SUCCESS',
    );
  }

  async logoutAll(req: Request, res: Response) {
    return this.handleLogoutRequest(
      req,
      res,
      (sessionId, bearer, bodyToken) =>
        this.authService.logoutAllDevices(sessionId, bearer, bodyToken),
      'Mechanic logged out from all devices successfully',
      'LOGOUT_ALL_SUCCESS',
    );
  }

  async backchannelLogout(req: Request, res: Response) {
    res.set('Cache-Control', 'no-store');
    const logoutToken = req.body?.logout_token;
    if (typeof logoutToken !== 'string' || !logoutToken) {
      return res.status(400).json({ error: 'invalid_request' });
    }
    try {
      const mechanicIssuer = `${(process.env.AUTHENTIK_URL || '').replace(/\/$/, '')}/application/o/${process.env.AUTHENTIK_MECHANIC_FREELAND_APP_SLUG}/`;
      const payload = await verifyLogoutToken(
        logoutToken,
        process.env.AUTHENTIK_MECHANIC_FREELAND_CLIENT_ID,
        mechanicIssuer,
      );
      await this.authService.handleBackchannelLogout({
        sub: typeof payload.sub === 'string' ? payload.sub : undefined,
        sid: typeof payload.sid === 'string' ? payload.sid : undefined,
      });
      return res.status(200).end();
    } catch (err) {
      console.warn(
        '[BackchannelLogout] rejected logout_token:',
        err instanceof Error ? err.message : err,
      );
      return res.status(400).json({ error: 'invalid_request' });
    }
  }
}
