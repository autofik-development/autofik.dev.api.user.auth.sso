import crypto from 'crypto';
import { Request, Response } from 'express';
import { UserAuthService, VerifyOtpParams, VerifyOtpResult } from '../services';
import { AuthError, ErrorCodeUtiles, ApiResponse, UUID_RE } from '../utils';

export class UserLoginController {
  private authService: UserAuthService;

  constructor() {
    this.authService = new UserAuthService();

    this.requestTelegramOtp = this.requestTelegramOtp.bind(this);
    this.requestSmsOtp = this.requestSmsOtp.bind(this);
    this.verifySmsOtp = this.verifySmsOtp.bind(this);
    this.verifyTelegramOtp = this.verifyTelegramOtp.bind(this);
    this.resendTelegramOtp = this.resendTelegramOtp.bind(this);
    this.resendSmsOtp = this.resendSmsOtp.bind(this);
    this.refreshSession = this.refreshSession.bind(this);
    this.logout = this.logout.bind(this);
    this.authStart = this.authStart.bind(this);
    this.authCallback = this.authCallback.bind(this);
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
        return ApiResponse.failure(res, 'code is required (phone or requestId)', 'VALIDATION_ERROR', 400);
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
      const { phone } = req.body || {};
      if (!phone) {
        return ApiResponse.failure(res, 'phone is required', 'VALIDATION_ERROR', 400);
      }
      const result = await this.authService.requestOtp(String(phone));
      return ApiResponse.success(res, result, 'OTP request sent successfully', 'REQUEST_OTP_SUCCESS');
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async requestSmsOtp(req: Request, res: Response) {
    try {
      const { phone } = req.body || {};
      if (!phone) {
        return ApiResponse.failure(res, 'phone is required', 'VALIDATION_ERROR', 400);
      }
      const result = await this.authService.requestSmsOtp(String(phone));
      return ApiResponse.success(res, result, 'SMS OTP request sent successfully', 'REQUEST_SMS_OTP_SUCCESS');
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async verifyTelegramOtp(req: Request, res: Response) {
    return this.handleOtpVerify(
      req,
      res,
      this.authService.verifyOtp.bind(this.authService),
      'Telegram OTP verified successfully',
      'OTP_VERIFY_SUCCESS',
    );
  }

  async verifySmsOtp(req: Request, res: Response) {
    return this.handleOtpVerify(
      req,
      res,
      this.authService.verifySmsOtp.bind(this.authService),
      'SMS OTP verified successfully',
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
      return ApiResponse.success(res, result, 'Telegram OTP resent successfully', 'RESEND_OTP_SUCCESS');
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async resendSmsOtp(req: Request, res: Response) {
    try {
      const { phone } = req.body || {};
      if (!phone) {
        return ApiResponse.failure(res, 'phone is required', 'VALIDATION_ERROR', 400);
      }
      const result = await this.authService.resendOtpViaSms(String(phone));
      return ApiResponse.success(res, result, 'SMS OTP resent successfully', 'RESEND_SMS_OTP_SUCCESS');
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
      const result = await this.authService.refreshSession(auth.sessionId);
      return ApiResponse.success(res, result, 'Session refreshed successfully', 'TOKEN_REFRESH_SUCCESS');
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

  async logout(req: Request, res: Response) {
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
      const rawBearer = (req.headers.authorization?.match(/^Bearer (.+)$/i) ?? [])[1] ?? '';
      const bearerToken = rawBearer && !UUID_RE.test(rawBearer) ? rawBearer : undefined;
      const { accessToken: bodyAccessToken } = req.body || {};
      await this.authService.logout(
        auth.sessionId,
        bearerToken,
        typeof bodyAccessToken === 'string' ? bodyAccessToken : undefined,
      );
      return ApiResponse.success(
        res,
        { sessionId: auth.sessionId },
        'Logged out successfully',
        'LOGOUT_SUCCESS',
      );
    } catch (err) {
      return this.handleError(res, err);
    }
  }
}
