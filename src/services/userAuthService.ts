import crypto from 'crypto';
import { AuthIdentityRepository } from '../repositories/userAuthRepository';
import { AuthProvider } from '../entities/userAuthIdentity';
import { LoginType } from '../entities/user';
import { UserGender } from '../entities/userProfile';
import { AuthError } from '../utils/errors';
import { AuthentikService } from './authentikService';
import { DeviceService } from './deviceService';
import { OtpRequestResult, OtpService } from './otpService';
import { SessionService } from './sessionService';
import { UserService } from './userService';

const E164_PATTERN = /^\+[1-9]\d{6,14}$/;

export interface VerifyOtpParams {
  phone: string;
  code: string;
  requestId: string;
  clientDeviceId?: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface VerifyOtpResult {
  isNewUser: boolean;
  authentikSub: string;
  user: {
    id: string;
    phoneNumber?: string;
    profile?: {
      username?: string;
      profileImage?: string;
      gender?: UserGender;
      dob?: Date;
    };
  };
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: Date;
  refreshTokenExpiresAt: Date;
  sessionId: string;
}

export class UserAuthService {
  private otpService = new OtpService();
  private userService = new UserService();
  private sessionService = new SessionService();
  private deviceService = new DeviceService();
  private authIdentityRepository = new AuthIdentityRepository();
  private authentikService = new AuthentikService();

  /**
   * Send a Telegram Gateway verification message to the given phone number.
   */
  async requestOtp(phoneRaw: string): Promise<OtpRequestResult> {
    const phone = this.normalizePhone(phoneRaw);
    if (!phone) {
      throw new AuthError(
        'INVALID_PHONE',
        400,
        'A valid phone number in E.164 format (e.g. +628123456789) is required',
      );
    }

    const existingUser = await this.userService.findByPhone(phone);
    return await this.otpService.requestOtp(phone, existingUser?.id);
  }

  /**
   * Verify a Telegram Gateway OTP and log the user in, provisioning a new
   * user/device/session as needed.
   */
  async verifyOtp(params: VerifyOtpParams): Promise<VerifyOtpResult> {
    const phone = this.normalizePhone(params.phone);
    if (!phone) {
      throw new AuthError(
        'INVALID_PHONE',
        400,
        'A valid phone number in E.164 format (e.g. +628123456789) is required',
      );
    }

    const verification = await this.otpService.verifyOtp(params.requestId, params.code);
    if (!verification.verified) {
      throw new AuthError('INVALID_OTP', 400, verification.error || 'Invalid OTP');
    }

    let user = await this.userService.findByPhone(phone);
    let isNewUser = false;

    if (!user) {
      user = await this.userService.createWithPhone(phone, LoginType.TELEGRAM);
      isNewUser = true;
    }

    await this.authIdentityRepository.createOrUpdate(AuthProvider.TELEGRAM, phone, {
      userId: user.id,
    });

    await this.otpService.linkToUser(verification.otpToken!, user.id);

    let authentikSub = user.authentikUserId || '';
    if (!user.authentikUserId) {
      const provisioned = await this.authentikService.provisionUser(phone, user.id);
      authentikSub = provisioned.authentikSub;
    }

    const clientDeviceId = params.clientDeviceId || crypto.randomUUID();
    const device = await this.deviceService.findOrCreate(user.id, clientDeviceId, {
      userAgent: params.userAgent,
      ip: params.ipAddress,
    });

    const tokens = await this.sessionService.issueTokens(user, device.id, {
      profileVerify: Boolean(user.profile?.username),
    });

    await this.userService.updateLastLogin(user.id);

    return {
      isNewUser,
      authentikSub,
      user: {
        id: user.id,
        phoneNumber: user.phoneNumber,
        profile: user.profile
          ? {
              username: user.profile.username,
              profileImage: user.profile.profileImage,
              gender: user.profile.gender,
              dob: user.profile.dob,
            }
          : undefined,
      },
      ...tokens,
    };
  }

  /** Normalizes to E.164 (e.g. +628123456789), or '' if invalid. */
  private normalizePhone(phone: string): string {
    const trimmed = (phone || '').trim();
    return E164_PATTERN.test(trimmed) ? trimmed : '';
  }
}
