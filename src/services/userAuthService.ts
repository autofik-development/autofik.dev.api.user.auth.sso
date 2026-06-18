import crypto from 'crypto';
import { UserAuthRepository } from '../repositories';
import { AuthProvider } from '../entities';
import { LoginType } from '../entities/user';
import { Channel } from '../entities/userVerifyOtp';
import { UserGender } from '../entities/userProfile';
import { AuthError } from '../utils/errorsUtiles';
import { AuthentikServiceUtiles } from '../utils';
import { UserDeviceService } from './userDeviceService';
import { OtpRequestResult, UserOtpService, SmsOtpRequestResult } from './userOtpService';
import { SessionServiceUtiles } from '../utils';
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

export interface VerifySmsOtpParams {
  phone: string;
  code: string;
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
  private otpService = new UserOtpService();
  private userService = new UserService();
  private sessionService = new SessionServiceUtiles();
  private deviceService = new UserDeviceService();
  private userAuthRepository = new UserAuthRepository();
  private authentikService = new AuthentikServiceUtiles();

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

  async requestSmsOtp(phoneRaw: string): Promise<SmsOtpRequestResult> {
    const phone = this.normalizePhone(phoneRaw);
    if (!phone) {
      throw new AuthError(
        'INVALID_PHONE',
        400,
        'A valid phone number in E.164 format (e.g. +628123456789) is required',
      );
    }
    const existingUser = await this.userService.findByPhone(phone);
    return await this.otpService.sendSmsOtp(phone, existingUser?.id);
  }

  async verifySmsOtp(params: VerifySmsOtpParams): Promise<VerifyOtpResult> {
    const phone = this.normalizePhone(params.phone);
    if (!phone) {
      throw new AuthError(
        'INVALID_PHONE',
        400,
        'A valid phone number in E.164 format (e.g. +628123456789) is required',
      );
    }

    const verification = await this.otpService.verifySmsOtp(phone, params.code);
    if (!verification.verified) {
      throw new AuthError('INVALID_OTP', 400, verification.error || 'Invalid OTP');
    }

    let user = await this.userService.findByPhone(phone);
    let isNewUser = false;

    if (!user) {
      user = await this.userService.createWithPhone(phone, LoginType.PHONE);
      isNewUser = true;
    } else if (user.loginType !== LoginType.PHONE) {
      await this.userService.updateLoginType(user.id, LoginType.PHONE);
      user.loginType = LoginType.PHONE;
    }

    await this.userAuthRepository.createOrUpdate(AuthProvider.PHONE, phone, {
      userId: user.id,
    });

    await this.otpService.linkToUser(verification.otpToken!, user.id);

    let authentikSub = user.authentikUserId || '';
    if (!user.authentikUserId) {
      const provisioned = await this.authentikService.provisionUser(phone, user.id);
      authentikSub = provisioned.authentikSub;
      if (!authentikSub) {
        console.error(
          `[UserAuthService] Authentik provisioning returned empty sub for userId=${user.id}. ` +
            'Check AUTHENTIK_URL, AUTHENTIK_API_TOKEN env vars and Authentik service availability.',
        );
      }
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

    const isSms = verification.channel === Channel.OTP_SMS;
    const loginType = isSms ? LoginType.PHONE : LoginType.TELEGRAM;
    const authProvider = isSms ? AuthProvider.PHONE : AuthProvider.TELEGRAM;

    let user = await this.userService.findByPhone(phone);
    let isNewUser = false;

    if (!user) {
      user = await this.userService.createWithPhone(phone, loginType);
      isNewUser = true;
    } else if (user.loginType !== loginType) {
      await this.userService.updateLoginType(user.id, loginType);
      user.loginType = loginType;
    }

    await this.userAuthRepository.createOrUpdate(authProvider, phone, {
      userId: user.id,
    });

    await this.otpService.linkToUser(verification.otpToken!, user.id);

    let authentikSub = user.authentikUserId || '';
    if (!user.authentikUserId) {
      const provisioned = await this.authentikService.provisionUser(phone, user.id);
      authentikSub = provisioned.authentikSub;
      if (!authentikSub) {
        console.error(
          `[UserAuthService] Authentik provisioning returned empty sub for userId=${user.id}. ` +
            'Check AUTHENTIK_URL, AUTHENTIK_API_TOKEN env vars and Authentik service availability.',
        );
      }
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
