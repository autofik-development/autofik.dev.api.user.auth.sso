import { Request, Response } from 'express';
import { UserGender } from '../enum';
import { UserOtpService } from '../services';
import { AuthentikServiceUtiles, SessionServiceUtiles } from '../utils';
import { UserAuthService } from '../services';
import { UserService } from '../services';
import { AuthError, ErrorCodeUtiles } from '../utils';

export class UserLoginController {
  private authService: UserAuthService;
  private otpService: UserOtpService;
  private userService: UserService;
  private authentikService: AuthentikServiceUtiles;
  private sessionService: SessionServiceUtiles;

  constructor() {
    this.authService = new UserAuthService();
    this.otpService = new UserOtpService();
    this.userService = new UserService();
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
      const { phone, code, requestId, deviceId } = req.body || {};

      if (!phone || !code || !requestId) {
        return res.status(400).json({
          error: 'phone, code and requestId are required',
        });
      }

      const { ipAddress, userAgent } = this.getClientInfo(req);

      const result = await this.authService.verifySmsOtp({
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
        await this.authentikService.deleteAppPassword(record.refreshToken);
      }

      await this.sessionService.revoke(auth.sessionId);
      return res.json({ success: true });
    } catch (err) {
      return this.handleError(res, err);
    }
  }

   async updateProfile(req: Request, res: Response) {
    try {
      const auth = req.auth;

      if (!auth) {
        return res.status(401).json({
          error: ErrorCodeUtiles.INVALID_TOKEN.message,
        });
      }

      const { username, gender, dob, role, profileImage } = req.body || {};
      const uploadedFile = req.file;

      const genderValue =
        typeof gender === 'string' && Object.values(UserGender).includes(gender as UserGender)
          ? (gender as UserGender)
          : undefined;

      let finalProfileImage = profileImage !== undefined && profileImage !== null && profileImage !== ''
        ? String(profileImage)
        : undefined;

      if (uploadedFile) {
        try {
          finalProfileImage = await this.userService.uploadProfileImage(
            auth.sub,
            uploadedFile.buffer,
            uploadedFile.mimetype,
            uploadedFile.originalname,
          );
        } catch (uploadErr) {
          console.error('[updateProfile] Minio upload failed:', uploadErr);
          return res.status(500).json({
            error: uploadErr instanceof Error ? uploadErr.message : 'Failed to upload profile image',
          });
        }
      }

      const profile = await this.userService.updateProfile(auth.sub, {
        username: username ? String(username) : undefined,
        profileImage: finalProfileImage,
        gender: genderValue,
        dob: dob ? new Date(dob) : undefined,
      });

      const user = await this.userService.findById(auth.sub);

      if (user?.authentikUserId) {
        await this.authentikService.setProfileVerified(user.authentikUserId);
        const groupName = role || user.role || 'user';
        await this.authentikService
          .assignRoleGroup(user.authentikUserId, groupName)
          .catch(() => {});
      }

      const isNowVerified = await this.userService.ensureVerificationRecord(auth.sub);

      await this.otpService.clearSetupToken(auth.sub);
      await this.sessionService.updateProfileVerify(auth.sessionId, isNowVerified);

      let accessToken: string | undefined;
      let accessTokenExpiresAt: Date | undefined;
      const session = await this.sessionService.findById(auth.sessionId);
      if (session?.refreshToken && user?.phoneNumber) {
        try {
          const minted = await this.authentikService.refreshAccessToken(
            session.refreshToken,
            user.phoneNumber,
          );
          accessToken = minted.accessToken;
          accessTokenExpiresAt = new Date(Date.now() + minted.expiresIn * 1000);
        } catch {
        }
      }

      return res.json({
        user: {
          id: user?.id,
          phoneNumber: user?.phoneNumber,
          profile,
        },
        ...(accessToken ? { accessToken, accessTokenExpiresAt } : {}),
        refreshToken: auth.sessionId,
      });
    } catch (err) {
      return this.handleError(res, err);
    }
  }
}
