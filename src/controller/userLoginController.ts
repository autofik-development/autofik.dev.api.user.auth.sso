import { Request, Response } from 'express';
import { UserOtpService, UserAuthService } from '../services';
import {
  AuthentikServiceUtiles,
  SessionServiceUtiles,
  AuthError,
  ErrorCodeUtiles,
  ApiResponse,
} from '../utils';

export class UserLoginController {
  private authService: UserAuthService;
  private otpService: UserOtpService;
  private authentikService: AuthentikServiceUtiles;
  private sessionService: SessionServiceUtiles;

  constructor() {
    this.authService = new UserAuthService();
    this.otpService = new UserOtpService();
    this.authentikService = new AuthentikServiceUtiles();
    this.sessionService = new SessionServiceUtiles();

    this.requestTelegramOtp = this.requestTelegramOtp.bind(this);
    this.requestSmsOtp = this.requestSmsOtp.bind(this);
    this.verifySmsOtp = this.verifySmsOtp.bind(this);
    this.verifyTelegramOtp = this.verifyTelegramOtp.bind(this);
    this.resendTelegramOtp = this.resendTelegramOtp.bind(this);
    this.resendSmsOtp = this.resendSmsOtp.bind(this);
    this.refreshSession = this.refreshSession.bind(this);
    this.logout = this.logout.bind(this);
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

  /**
   * Sends Telegram OTP
   */
  async requestTelegramOtp(req: Request, res: Response) {
    try {
      const { phone } = req.body || {};

      if (!phone) {
        return ApiResponse.failure(res, 'phone is required', 'VALIDATION_ERROR', 400);
      }

      const result = await this.authService.requestOtp(String(phone));
      return ApiResponse.success(
        res,
        result,
        'OTP request sent successfully',
        'REQUEST_OTP_SUCCESS',
      );
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  /**
   * Sends SMS OTP
   */
  async requestSmsOtp(req: Request, res: Response) {
    try {
      const { phone } = req.body || {};

      if (!phone) {
        return ApiResponse.failure(res, 'phone is required', 'VALIDATION_ERROR', 400);
      }

      const result = await this.authService.requestSmsOtp(String(phone));
      return ApiResponse.success(
        res,
        result,
        'SMS OTP request sent successfully',
        'REQUEST_SMS_OTP_SUCCESS',
      );
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  /**
   * Verify SMS OTP
   */
  async verifySmsOtp(req: Request, res: Response) {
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

      const result = await this.authService.verifySmsOtp({
        phone: phone ? String(phone) : undefined,
        code: String(code),
        requestId: requestId ? String(requestId) : undefined,
        clientDeviceId: deviceId ? String(deviceId) : undefined,
        ipAddress,
        userAgent,
      });

      return ApiResponse.success(
        res,
        result,
        'SMS OTP verified successfully',
        'SMS_OTP_VERIFY_SUCCESS',
      );
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async verifyTelegramOtp(req: Request, res: Response) {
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

      const result = await this.authService.verifyOtp({
        phone: phone ? String(phone) : undefined,
        code: String(code),
        requestId: requestId ? String(requestId) : undefined,
        clientDeviceId: deviceId ? String(deviceId) : undefined,
        ipAddress,
        userAgent,
      });

      return ApiResponse.success(
        res,
        result,
        'Telegram OTP verified successfully',
        'OTP_VERIFY_SUCCESS',
      );
    } catch (err) {
      return this.handleError(res, err);
    }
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
        'Telegram OTP resent successfully',
        'RESEND_OTP_SUCCESS',
      );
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
      return ApiResponse.success(
        res,
        result,
        'SMS OTP resent successfully',
        'RESEND_SMS_OTP_SUCCESS',
      );
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async refreshSession(req: Request, res: Response) {
    try {
      const { sessionId } = req.body || {};

      if (!sessionId) {
        return ApiResponse.failure(res, 'sessionId is required', 'VALIDATION_ERROR', 400);
      }

      const result = await this.authService.refreshSession(String(sessionId));
      return ApiResponse.success(
        res,
        result,
        'Session refreshed successfully',
        'TOKEN_REFRESH_SUCCESS',
      );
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

      const record = await this.sessionService.findById(auth.sessionId);

      if (record?.refreshToken) {
        await this.authentikService.deleteAppPassword(record.refreshToken);
      }

      await this.sessionService.revoke(auth.sessionId);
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
