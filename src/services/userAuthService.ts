import crypto from 'crypto';
import { UserAuthRepository } from '../repositories';
import { AuthError, AuthentikServiceUtiles, SessionServiceUtiles } from '../utils';
import { UserDeviceService } from './userDeviceService';
import { OtpRequestResult, UserOtpService } from './userOtpService';
import { UserService } from './userService';
import { AuthProvider, Channel, LoginType, UserGender, UserRole, UserStatus } from '../enum';
import { getRedisClient } from '../config';

const E164_PATTERN = /^\+[1-9]\d{6,14}$/;

export interface VerifyOtpParams {
  phone?: string;
  code: string;
  requestId?: string;
  clientDeviceId?: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface VerifySmsOtpParams {
  phone?: string;
  code: string;
  requestId?: string;
  clientDeviceId?: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface VerifyOtpResult {
  state: 'register' | 'resume_onboarding' | 'login';
  isNewUser: boolean;
  user: {
    id: string;
    phoneNumber?: string;
    role: UserRole;
    referralCode?: string;
    userStatus?: UserStatus;
    profile?: {
      username?: string;
      profileImage?: string;
      gender?: UserGender;
      dob?: Date;
    };
  };
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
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

  async requestSmsOtp(phoneRaw: string): Promise<OtpRequestResult> {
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
    if (!params.requestId && !params.phone) {
      throw new AuthError('INVALID_PHONE', 400, 'Either phone or requestId is required');
    }

    const verification = await this.otpService.verifyOtp(
      params.requestId || params.phone!,
      params.code,
      { fromPhone: !params.requestId },
    );
    if (!verification.verified) {
      throw new AuthError('INVALID_OTP', 400, verification.error || 'Invalid OTP');
    }

    const phone = this.normalizePhone(verification.phone ?? params.phone ?? '');
    if (!phone) {
      throw new AuthError(
        'INVALID_PHONE',
        400,
        'A valid phone number in E.164 format (e.g. +628123456789) is required',
      );
    }

    return await this.finalizeLogin(
      phone,
      LoginType.PHONE,
      AuthProvider.PHONE,
      verification.otpToken!,
      params,
    );
  }

  async verifyOtp(params: VerifyOtpParams): Promise<VerifyOtpResult> {
    if (!params.requestId && !params.phone) {
      throw new AuthError('INVALID_PHONE', 400, 'Either phone or requestId is required');
    }

    const verification = await this.otpService.verifyOtp(
      params.requestId || params.phone!,
      params.code,
      { fromPhone: !params.requestId },
    );
    if (!verification.verified) {
      throw new AuthError('INVALID_OTP', 400, verification.error || 'Invalid OTP');
    }

    const phone = this.normalizePhone(verification.phone ?? params.phone ?? '');
    if (!phone) {
      throw new AuthError(
        'INVALID_PHONE',
        400,
        'A valid phone number in E.164 format (e.g. +628123456789) is required',
      );
    }

    const isSms = verification.channel === Channel.OTP_SMS;
    const loginType = isSms ? LoginType.PHONE : LoginType.TELEGRAM;
    const authProvider = isSms ? AuthProvider.PHONE : AuthProvider.TELEGRAM;

    return await this.finalizeLogin(phone, loginType, authProvider, verification.otpToken!, params);
  }

  async resendOtpViaTelegram(phoneRaw: string): Promise<OtpRequestResult> {
    const phone = this.normalizePhone(phoneRaw);
    if (!phone) {
      throw new AuthError(
        'INVALID_PHONE',
        400,
        'A valid phone number in E.164 format (e.g. +628123456789) is required',
      );
    }
    const existingUser = await this.userService.findByPhone(phone);
    return await this.otpService.resendOtpViaTelegram(phone, existingUser?.id);
  }

  async resendOtpViaSms(phoneRaw: string): Promise<OtpRequestResult> {
    const phone = this.normalizePhone(phoneRaw);
    if (!phone) {
      throw new AuthError(
        'INVALID_PHONE',
        400,
        'A valid phone number in E.164 format (e.g. +628123456789) is required',
      );
    }
    const existingUser = await this.userService.findByPhone(phone);
    return await this.otpService.resendOtpViaSms(phone, existingUser?.id);
  }

  async refreshSession(sessionId: string): Promise<{
    state: 'refresh';
    accessToken: string;
    accessTokenExpiresAt: string;
    refreshToken: string;
    refreshTokenExpiresAt: string;
  }> {
    const record = await this.sessionService.findById(sessionId);
    if (!record || !record.user || !record.refreshToken) {
      throw new AuthError('INVALID_SESSION', 401, 'Session not found or expired');
    }

    let minted: { accessToken: string; refreshToken: string; expiresIn: number };
    try {
      minted = await this.authentikService.refreshOAuthToken(record.refreshToken);
    } catch {
      throw new AuthError('AUTHENTIK_ERROR', 503, 'Failed to refresh with identity provider');
    }

    await this.sessionService.updateRefreshToken(sessionId, minted.refreshToken);

    const accessTokenExpiresAt = new Date(Date.now() + minted.expiresIn * 1000)
      .toISOString()
      .replace('T', ' ')
      .replace(/\.\d{3}Z$/, ' UTC');

    const refreshTokenExpiresAt = (record.expiresAt ?? new Date())
      .toISOString()
      .replace('T', ' ')
      .replace(/\.\d{3}Z$/, ' UTC');

    return {
      state: 'refresh',
      accessToken: minted.accessToken,
      accessTokenExpiresAt,
      refreshToken: sessionId,
      refreshTokenExpiresAt,
    };
  }

  async logout(sessionId: string, bearerToken?: string, bodyAccessToken?: string): Promise<void> {
    if (bearerToken) {
      await this.authentikService.revokeAccessToken(bearerToken).catch(() => {});
    }
    if (bodyAccessToken) {
      await this.authentikService.revokeAccessToken(bodyAccessToken).catch(() => {});
    }
    const record = await this.sessionService.findById(sessionId);
    if (record?.refreshToken) {
      await this.authentikService.revokeRefreshToken(record.refreshToken).catch(() => {});
    }
    await this.sessionService.revoke(sessionId);
  }

  async buildOAuthUrl(deviceId: string, cookieToken: string): Promise<string> {
    const nonce = crypto.randomUUID();
    await getRedisClient().set(`oauth:nonce:${cookieToken}`, nonce, 'EX', 300);
    return this.authentikService.buildAuthUrl(deviceId, nonce);
  }

  async handleOAuthCallback(
    code: string,
    state: string,
    params: { ipAddress?: string; userAgent?: string; cookieToken?: string },
  ): Promise<VerifyOtpResult> {
    let clientDeviceId: string;
    try {
      const decoded = JSON.parse(Buffer.from(state, 'base64url').toString());

      if (!params.cookieToken) {
        throw new AuthError('INVALID_STATE', 400, 'OAuth session cookie missing');
      }
      const storedNonce = await getRedisClient().get(`oauth:nonce:${params.cookieToken}`);
      if (!storedNonce || decoded.nonce !== storedNonce) {
        throw new AuthError('INVALID_STATE', 400, 'OAuth state mismatch');
      }
      await getRedisClient().del(`oauth:nonce:${params.cookieToken}`);

      clientDeviceId = decoded.deviceId || crypto.randomUUID();
    } catch (err) {
      if (err instanceof AuthError) throw err;
      clientDeviceId = crypto.randomUUID();
    }

    let oauthResult: {
      accessToken: string;
      refreshToken: string;
      expiresIn: number;
      preferredUsername: string;
      authentikPk: string;
    };
    try {
      oauthResult = await this.authentikService.exchangeCode(code);
    } catch (err) {
      throw new AuthError(
        'OAUTH_ERROR',
        502,
        err instanceof Error ? err.message : 'OAuth code exchange failed',
      );
    }

    const phone = `+${oauthResult.preferredUsername}`;
    if (!E164_PATTERN.test(phone)) {
      throw new AuthError(
        'OAUTH_ERROR',
        400,
        `Cannot resolve phone from Authentik username: ${oauthResult.preferredUsername}`,
      );
    }

    let user = await this.userService.findByPhone(phone);
    let isNewUser = false;

    if (user?.userStatus === UserStatus.SUSPENDED) {
      throw new AuthError('ACCOUNT_DISABLED', 403, 'This account has been suspended');
    }

    if (!user) {
      user = await this.userService.createWithPhone(phone, LoginType.PHONE);
      isNewUser = true;
    }

    if (!user.authentikUserId) {
      await this.userService.updateAuthentikId(user.id, oauthResult.authentikPk);
      user.authentikUserId = oauthResult.authentikPk;
    }

    await this.userAuthRepository.createOrUpdate(AuthProvider.PHONE, phone, { userId: user.id });

    const profileVerified = await this.userService.isProfileAndVehicleVerified(user.id);
    const loginState: VerifyOtpResult['state'] = isNewUser
      ? 'register'
      : !profileVerified
        ? 'resume_onboarding'
        : 'login';

    const device = await this.deviceService.findOrCreate(user.id, clientDeviceId, {
      userAgent: params.userAgent,
      ip: params.ipAddress,
    });

    const tokens = await this.sessionService.issueTokens(
      user,
      device.id,
      oauthResult.refreshToken,
      oauthResult.accessToken,
      { profileVerify: profileVerified, expiresIn: oauthResult.expiresIn },
    );

    await this.userService.updateLastLogin(user.id);

    return {
      state: loginState,
      isNewUser,
      user: {
        id: user.id,
        phoneNumber: user.phoneNumber,
        role: user.role,
        profile: user.profile
          ? {
              username: user.profile.username,
              profileImage: user.profile.profileImage,
              gender: user.profile.gender,
              dob: user.profile.dob,
            }
          : undefined,
      },
      accessToken: tokens.accessToken,
      accessTokenExpiresAt: tokens.accessTokenExpiresAt,
      refreshToken: tokens.sessionId,
    };
  }

  private async finalizeLogin(
    phone: string,
    loginType: LoginType,
    authProvider: AuthProvider,
    otpToken: string,
    params: { clientDeviceId?: string; ipAddress?: string; userAgent?: string },
  ): Promise<VerifyOtpResult> {
    let user = await this.userService.findByPhone(phone);
    let isNewUser = false;

    if (user?.userStatus === UserStatus.SUSPENDED) {
      throw new AuthError('ACCOUNT_DISABLED', 403, 'This account has been suspended');
    }

    if (!user) {
      user = await this.userService.createWithPhone(phone, loginType);
      isNewUser = true;
    } else if (user.loginType !== loginType) {
      await this.userService.updateLoginType(user.id, loginType);
      user.loginType = loginType;
    }

    await this.userAuthRepository.createOrUpdate(authProvider, phone, { userId: user.id });
    await this.otpService.linkToUser(otpToken, user.id);

    const clientDeviceId = params.clientDeviceId || crypto.randomUUID();
    const device = await this.deviceService.findOrCreate(user.id, clientDeviceId, {
      userAgent: params.userAgent,
      ip: params.ipAddress,
    });

    let authentikSub = user.authentikUserId || '';
    if (!user.authentikUserId) {
      const provisioned = await this.authentikService.provisionUser(phone, user.id);
      authentikSub = provisioned.authentikSub;
    }
    if (!authentikSub) {
      throw new AuthError('PROVISIONING_FAILED', 503, 'Failed to set up user in identity provider');
    }

    let oauthTokens: { accessToken: string; refreshToken: string; expiresIn: number };
    try {
      oauthTokens = await this.authentikService.getTokensForUser(authentikSub, phone);
    } catch (err) {
      throw new AuthError(
        'AUTHENTIK_ERROR',
        503,
        err instanceof Error ? err.message : 'Failed to obtain tokens from identity provider',
      );
    }

    const profileVerified = await this.userService.isProfileAndVehicleVerified(user.id);
    const state: VerifyOtpResult['state'] = isNewUser
      ? 'register'
      : !profileVerified
        ? 'resume_onboarding'
        : 'login';

    const tokens = await this.sessionService.issueTokens(
      user,
      device.id,
      oauthTokens.refreshToken,
      oauthTokens.accessToken,
      { profileVerify: profileVerified, expiresIn: oauthTokens.expiresIn },
    );

    await this.userService.updateLastLogin(user.id);

    return {
      state,
      isNewUser,
      user: {
        id: user.id,
        phoneNumber: user.phoneNumber,
        role: user.role,
        referralCode: user.referralCode,
        userStatus: user.userStatus,
        profile: user.profile
          ? {
              username: user.profile.username,
              profileImage: user.profile.profileImage,
              gender: user.profile.gender,
              dob: user.profile.dob,
            }
          : undefined,
      },
      accessToken: tokens.accessToken,
      accessTokenExpiresAt: tokens.accessTokenExpiresAt,
      refreshToken: tokens.sessionId,
    };
  }

  private normalizePhone(phone: string): string {
    const trimmed = (phone || '').trim();
    return E164_PATTERN.test(trimmed) ? trimmed : '';
  }
}
