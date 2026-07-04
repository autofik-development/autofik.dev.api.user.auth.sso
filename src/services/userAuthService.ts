import crypto from 'crypto';
import { AuthentikClient, getRedisClient } from '../config';
import { UserAuthRepository } from '../repositories';
import { AuthError, AuthentikServiceUtiles, SessionServiceUtiles } from '../utils';
import { generateCodeChallenge, generateCodeVerifier } from '../utils/pkce';
import { UserDeviceService } from './userDeviceService';
import { OtpRequestResult, UserOtpService } from './userOtpService';
import { UserService } from './userService';
import { AuthProvider, Channel, LoginType, UserGender, UserStatus } from '../enum';

const E164_PATTERN = /^\+[1-9]\d{6,14}$/;

type AuthFlow = 'legacy' | 'authentik_oidc';

export interface VerifyOtpParams {
  phone?: string;
  code: string;
  requestId?: string;
  clientDeviceId?: string;
  ipAddress?: string;
  userAgent?: string;
  authFlow?: AuthFlow;
  redirectUri?: string;
}

export interface VerifySmsOtpParams {
  phone?: string;
  code: string;
  requestId?: string;
  clientDeviceId?: string;
  ipAddress?: string;
  userAgent?: string;
  authFlow?: AuthFlow;
  redirectUri?: string;
}

export interface VerifyOtpResult {
  state: 'register' | 'resume_onboarding' | 'login';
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
  accessToken?: string;
  accessTokenExpiresAt?: Date;
  refreshToken?: string;
  idToken?: string;
  redirectUrl?: string;
  nextStep?: 'authentik_login';
  authorizationUrl?: string;
  authorizationParams?: {
    response_type: string;
    client_id: string;
    redirect_uri: string;
    scope: string;
    code_challenge: string;
    code_challenge_method: string;
    state: string;
  };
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

  async refreshSession(
    sessionId: string,
  ): Promise<{ state: 'refresh'; accessToken: string; accessTokenExpiresAt: Date }> {
    const record = await this.sessionService.findById(sessionId);
    if (!record || !record.user || !record.refreshToken) {
      throw new AuthError('INVALID_SESSION', 401, 'Session not found or expired');
    }

    const phone = record.user.phoneNumber;
    if (!phone) {
      throw new AuthError('INVALID_SESSION', 401, 'Session has no associated phone');
    }

    let minted: { accessToken: string; expiresIn: number };
    try {
      minted = await this.authentikService.refreshAccessToken(record.refreshToken);
    } catch {
      throw new AuthError('AUTHENTIK_ERROR', 503, 'Failed to refresh with identity provider');
    }

    const accessTokenExpiresAt = new Date(Date.now() + minted.expiresIn * 1000);
    return { state: 'refresh', accessToken: minted.accessToken, accessTokenExpiresAt };
  }

  private async finalizeLogin(
    phone: string,
    loginType: LoginType,
    authProvider: AuthProvider,
    otpToken: string,
    params: {
      clientDeviceId?: string;
      ipAddress?: string;
      userAgent?: string;
      authFlow?: AuthFlow;
      redirectUri?: string;
    },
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

    const profileVerified = await this.userService.isProfileAndVehicleVerified(user.id);
    const state: VerifyOtpResult['state'] = isNewUser
      ? 'register'
      : !profileVerified
        ? 'resume_onboarding'
        : 'login';

    const clientDeviceId = params.clientDeviceId || crypto.randomUUID();
    const device = await this.deviceService.findOrCreate(user.id, clientDeviceId, {
      userAgent: params.userAgent,
      ip: params.ipAddress,
    });

    let authentikSub = user.authentikUserId || '';

    if (params.authFlow === 'authentik_oidc') {
      if (!user.authentikUserId) {
        const provisioned = await this.authentikService.provisionUser(phone, user.id, device.id);
        authentikSub = provisioned.authentikSub;
      }

      const redirectUri = params.redirectUri || this.requireEnv('AUTHENTIK_REDIRECT_URI');
      const authorization = await this.buildAuthentikAuthorizationUrl(redirectUri);

      await this.userService.updateLastLogin(user.id);

      return {
        state,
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
        nextStep: 'authentik_login',
        redirectUrl: authorization.authorizationUrl,
        authorizationUrl: authorization.authorizationUrl,
        authorizationParams: authorization.authorizationParams,
      };
    }

    let appPasswordIdentifier = '';
    let appPasswordKey = '';

    if (!user.authentikUserId) {
      const provisioned = await this.authentikService.provisionUser(phone, user.id, device.id);
      authentikSub = provisioned.authentikSub;
      appPasswordIdentifier = provisioned.appPasswordIdentifier;
      appPasswordKey = provisioned.appPasswordKey;
    } else {
      const appPassword = await this.authentikService.getOrCreateAppPassword(
        authentikSub,
        device.id,
      );
      appPasswordIdentifier = appPassword.identifier;
      appPasswordKey = appPassword.key;
    }

    if (!appPasswordKey || !appPasswordIdentifier) {
      throw new AuthError('PROVISIONING_FAILED', 503, 'Failed to set up user authentication');
    }

    let minted: { accessToken: string; expiresIn: number; refreshToken?: string; idToken?: string };
    try {
      minted = await this.authentikService.mintToken(phone, appPasswordKey);
    } catch {
      throw new AuthError('AUTHENTIK_ERROR', 503, 'Failed to authenticate with identity provider');
    }

    const tokens = await this.sessionService.issueTokens(
      user,
      device.id,
      appPasswordIdentifier,
      minted.accessToken,
      {
        profileVerify: profileVerified,
        expiresIn: minted.expiresIn,
        refreshToken: minted.refreshToken,
        idToken: minted.idToken,
      },
    );

    await this.userService.updateLastLogin(user.id);

    return {
      state,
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
      accessToken: tokens.accessToken,
      accessTokenExpiresAt: tokens.accessTokenExpiresAt,
      refreshToken: tokens.refreshToken,
      idToken: tokens.idToken,
      redirectUrl: process.env.AUTHENTIK_REDIRECT_URI,
    };
  }

  private async buildAuthentikAuthorizationUrl(redirectUri: string): Promise<{
    authorizationUrl: string;
    authorizationParams: {
      response_type: string;
      client_id: string;
      redirect_uri: string;
      scope: string;
      code_challenge: string;
      code_challenge_method: string;
      state: string;
    };
  }> {
    const codeVerifier = generateCodeVerifier();
    const codeChallenge = generateCodeChallenge(codeVerifier);
    const state = crypto.randomUUID();

    const redis = getRedisClient();
    await redis.setex(
      `pkce:${state}`,
      600,
      JSON.stringify({ codeVerifier, redirectUri, createdAt: Date.now() }),
    );

    const client = new AuthentikClient({
      baseUrl: this.requireEnv('AUTHENTIK_URL'),
      clientId: this.requireEnv('AUTHENTIK_CLIENT_ID'),
      clientSecret: this.requireEnv('AUTHENTIK_CLIENT_SECRET'),
      redirectUri: this.requireEnv('AUTHENTIK_REDIRECT_URI'),
      apiToken: this.requireEnv('AUTHENTIK_API_TOKEN'),
      appSlug: this.requireEnv('AUTHENTIK_APP_SLUG'),
    });

    const authorizationParams = {
      response_type: 'code',
      client_id: this.requireEnv('AUTHENTIK_CLIENT_ID'),
      redirect_uri: redirectUri,
      scope: 'openid profile email offline_access',
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      state,
    };

    return {
      authorizationUrl: client.getAuthorizationUrl(codeChallenge, state, redirectUri),
      authorizationParams,
    };
  }

  private normalizePhone(phone: string): string {
    const trimmed = (phone || '').trim();
    return E164_PATTERN.test(trimmed) ? trimmed : '';
  }

  private requireEnv(name: string): string {
    const value = process.env[name];
    if (!value) {
      throw new Error(`Missing required environment variable: ${name}`);
    }
    return value;
  }
}
