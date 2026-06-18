import { Request, Response } from 'express';
import { UserGender } from '../enum';
import { UserOtpService } from '../services';
import { SessionServiceUtiles } from '../utils';
import { UserAuthService } from '../services';
import { UserService } from '../services';
import { AuthError, ErrorCodeUtiles } from '../utils';

export class UserLoginController {
  private authService: UserAuthService;
  private otpService: UserOtpService;
  private userService: UserService;
  private sessionService: SessionServiceUtiles;

  constructor() {
    this.authService = new UserAuthService();
    this.otpService = new UserOtpService();
    this.userService = new UserService();
    this.sessionService = new SessionServiceUtiles();

    this.requestTelegramOtp = this.requestTelegramOtp.bind(this);
    this.requestSmsOtp = this.requestSmsOtp.bind(this);
    this.verifySmsOtp = this.verifySmsOtp.bind(this);
    this.verifyTelegramOtp = this.verifyTelegramOtp.bind(this);
    this.refreshToken = this.refreshToken.bind(this);
    this.updateProfile = this.updateProfile.bind(this);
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
      const { phone, code, deviceId } = req.body || {};

      if (!phone || !code) {
        return res.status(400).json({
          error: 'phone and code are required',
        });
      }

      const { ipAddress, userAgent } = this.getClientInfo(req);

      const result = await this.authService.verifySmsOtp({
        phone: String(phone),
        code: String(code),
        clientDeviceId: deviceId ? String(deviceId) : undefined,
        ipAddress,
        userAgent,
      });

      return res.json(result);
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  /**
   * Verify Telegram OTP
   */
  async verifyTelegramOtp(req: Request, res: Response) {
    try {
      const { phone, code, requestId, deviceId } = req.body || {};

      if (!phone || !code || !requestId) {
        return res.status(400).json({
          error: 'phone, code and requestId are required',
        });
      }

      const { ipAddress, userAgent } = this.getClientInfo(req);

      const result = await this.authService.verifyOtp({
        phone: String(phone),
        code: String(code),
        requestId: String(requestId),
        clientDeviceId: deviceId ? String(deviceId) : undefined,
        ipAddress,
        userAgent,
      });

      return res.json(result);
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  /**
   * Refresh access token
   */
  async refreshToken(req: Request, res: Response) {
    try {
      const { refreshToken } = req.body || {};

      if (!refreshToken) {
        return res.status(400).json({
          error: 'refreshToken is required',
        });
      }

      const record = await this.sessionService.findByRefreshToken(String(refreshToken));

      if (!record || !record.user) {
        throw new AuthError(
          ErrorCodeUtiles.INVALID_TOKEN.code,
          ErrorCodeUtiles.INVALID_TOKEN.statusCode,
          ErrorCodeUtiles.INVALID_TOKEN.message,
        );
      }

      const tokens = await this.sessionService.issueTokens(record.user, record.deviceId, {
        profileVerify: record.profileVerify,
      });

      return res.json(tokens);
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  /**
   * Update profile
   */
  async updateProfile(req: Request, res: Response) {
    try {
      const auth = req.auth;

      if (!auth) {
        return res.status(401).json({
          error: ErrorCodeUtiles.INVALID_TOKEN.message,
        });
      }

      const { username, profileImage, gender, dob } = req.body || {};

      const genderValue =
        typeof gender === 'string' && Object.values(UserGender).includes(gender as UserGender)
          ? (gender as UserGender)
          : undefined;

      const profile = await this.userService.updateProfile(auth.sub, {
        username: username ? String(username) : undefined,
        profileImage: profileImage ? String(profileImage) : undefined,
        gender: genderValue,
        dob: dob ? new Date(dob) : undefined,
      });

      await this.sessionService.setProfileVerified(auth.sessionId);
      await this.otpService.clearSetupToken(auth.sub);

      const user = await this.userService.findById(auth.sub);

      return res.json({
        user: {
          id: user?.id,
          phoneNumber: user?.phoneNumber,
          profile,
        },
      });
    } catch (err) {
      return this.handleError(res, err);
    }
  }
}
