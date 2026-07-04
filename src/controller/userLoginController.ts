import { Request, Response } from 'express';
import { UserAuthService } from '../services/userAuthService';
import { UserOtpService } from '../services/userOtpService';
import { AuthentikServiceUtiles, SessionServiceUtiles, AuthError, ErrorCodeUtiles } from '../utils';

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
      return res.status(err.statusCode).json({
        error: err.message,
        code: err.code,
      });
    }

    console.error(err);

    return res.status(500).json({
      error: err instanceof Error ? err.message : 'Internal server error',
    });
  }

  /**
   * Sends Telegram OTP
   */
  async requestTelegramOtp(req: Request, res: Response) {
    try {
      const { phone } = req.body || {};

      if (!phone) {
        return res.status(400).json({
          error: 'phone is required',
        });
      }

      const result = await this.authService.requestOtp(String(phone));
      return res.json(result);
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
        return res.status(400).json({
          error: 'phone is required',
        });
      }

      const result = await this.authService.requestSmsOtp(String(phone));
      return res.json(result);
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  /**
   * Verify SMS OTP
   */
  async verifySmsOtp(req: Request, res: Response) {
    try {
      const { phone, code, requestId, deviceId, authFlow, redirectUri } = req.body || {};

      if (!code || (!phone && !requestId)) {
        return res.status(400).json({
          error: 'code is required (phone or requestId)',
        });
      }

      const { ipAddress, userAgent } = this.getClientInfo(req);

      const result = await this.authService.verifySmsOtp({
        phone: phone ? String(phone) : undefined,
        code: String(code),
        requestId: requestId ? String(requestId) : undefined,
        clientDeviceId: deviceId ? String(deviceId) : undefined,
        ipAddress,
        userAgent,
        authFlow: authFlow ? String(authFlow) as 'legacy' | 'authentik_oidc' : undefined,
        redirectUri: redirectUri ? String(redirectUri) : undefined,
      });

      return res.json(result);
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async verifyTelegramOtp(req: Request, res: Response) {
    try {
      const { phone, code, requestId, deviceId, authFlow, redirectUri } = req.body || {};

      if (!code || (!phone && !requestId)) {
        return res.status(400).json({
          error: 'code is required (phone or requestId)',
        });
      }

      const { ipAddress, userAgent } = this.getClientInfo(req);

      const result = await this.authService.verifyOtp({
        phone: phone ? String(phone) : undefined,
        code: String(code),
        requestId: requestId ? String(requestId) : undefined,
        clientDeviceId: deviceId ? String(deviceId) : undefined,
        ipAddress,
        userAgent,
        authFlow: authFlow ? String(authFlow) as 'legacy' | 'authentik_oidc' : undefined,
        redirectUri: redirectUri ? String(redirectUri) : undefined,
      });

      return res.json(result);
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async resendTelegramOtp(req: Request, res: Response) {
    try {
      const { phone } = req.body || {};

      if (!phone) {
        return res.status(400).json({ error: 'phone is required' });
      }

      const result = await this.authService.resendOtpViaTelegram(String(phone));
      return res.json(result);
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async resendSmsOtp(req: Request, res: Response) {
    try {
      const { phone } = req.body || {};

      if (!phone) {
        return res.status(400).json({ error: 'phone is required' });
      }

      const result = await this.authService.resendOtpViaSms(String(phone));
      return res.json(result);
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async refreshSession(req: Request, res: Response) {
    try {
      const { sessionId } = req.body || {};

      if (!sessionId) {
        return res.status(400).json({ error: 'sessionId is required' });
      }

      const result = await this.authService.refreshSession(String(sessionId));
      return res.json(result);
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async logout(req: Request, res: Response) {
    try {
      const auth = req.auth;

      if (!auth) {
        return res.status(401).json({ error: ErrorCodeUtiles.INVALID_TOKEN.message });
      }

      const record = await this.sessionService.findById(auth.sessionId);

      if (record?.refreshToken) {
        try {
          await this.authentikService.revokeToken(record.refreshToken);
        } catch {
          // best-effort revoke
        }
      }

      await this.sessionService.revoke(auth.sessionId);
      return res.json({ success: true });
    } catch (err) {
      return this.handleError(res, err);
    }
  }
}
