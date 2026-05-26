import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { UserService } from './userService';
import { SessionService } from './sessionService';
import { UserAuthRepository } from '../repositories/userAuthRepository';
import { AuthentikClient } from '../config/authentikConfigs';
import { OtpService } from './otpService';
import { UserProfile } from '../entities/userProfile';

const ACCESS_TOKEN_EXP = process.env.ACCESS_TOKEN_EXP || '15m';
const REFRESH_TOKEN_EXP = process.env.REFRESH_TOKEN_EXP || '7d';
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret';

export interface OtpLoginResult {
  success: boolean;
  error?: string;
  isNewUser?: boolean;
  authentikSub?: string;
  user?: UserProfile;
  accessToken?: string;
  refreshToken?: string;
  accessTokenExpiresAt?: Date;
  refreshTokenExpiresAt?: Date;
  sessionId?: string;
}

export class UserAuthService {
  private userService: UserService;
  private sessionService: SessionService;
  private userAuthRepository: UserAuthRepository;
  private otpService: OtpService;
  private authentikClient?: AuthentikClient;

  constructor() {
    this.userService = new UserService();
    this.sessionService = new SessionService();
    this.userAuthRepository = new UserAuthRepository();
    this.otpService = new OtpService();
  }

  /**
   * Login or register user via Telegram payload
   * telegramPayload should contain at least: id, username, first_name, last_name, photo_url, email (optional)
   */
  async loginWithTelegram(telegramPayload: any, ipAddress?: string, userAgent?: string) {
    const provider = 'telegram';
    const providerUserId = String(telegramPayload.id);

    // Try to find existing mapping
    let mapping = await this.userAuthRepository.findByProvider(provider, providerUserId);
    let user = mapping?.user || null;

    if (!user) {
      // Create a new user profile
      const usernameBase = telegramPayload.username || `tg_${providerUserId}`;
      const email = telegramPayload.email || `${providerUserId}@telegram.local`;

      user = await this.userService.createUserProfile({
        authentikId: `telegram:${providerUserId}`,
        username: usernameBase,
        email,
        firstName: telegramPayload.first_name,
        lastName: telegramPayload.last_name,
        avatar: telegramPayload.photo_url,
        metadata: { avatar: telegramPayload.photo_url },
      });

      // Link provider mapping
      mapping = await this.userAuthRepository.create({
        provider,
        providerUserId,
        userId: user.id,
        providerUsername: telegramPayload.username,
        providerDisplayName:
          `${telegramPayload.first_name || ''} ${telegramPayload.last_name || ''}`.trim(),
        providerEmail: telegramPayload.email,
        metadata: telegramPayload,
      });
    }

    const sessionPayload = await this.createSessionTokens(
      user.id,
      'telegram',
      ipAddress,
      userAgent,
    );

    return {
      user,
      ...sessionPayload,
    };
  }

  async requestOtp(phone: string, ipAddress?: string, userAgent?: string) {
    return await this.otpService.requestOtp(phone, 'login', ipAddress, userAgent);
  }

  async verifyOtp(
    phone: string,
    code: string,
    requestId: string,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<OtpLoginResult> {
    const verification = await this.otpService.verifyOtp(phone, code, requestId, 'login');
    if (!verification.success) {
      return verification;
    }

    const normalizedPhone = this.normalizePhone(phone);
    let user = await this.userService.findByPhone(normalizedPhone);
    let isNewUser = false;

    if (!user) {
      const usernameBase = this.buildPhoneUsername(normalizedPhone);
      const username = await this.ensureUniqueUsername(usernameBase);
      const emailBase = this.buildPhoneEmail(normalizedPhone);
      const email = await this.ensureUniqueEmail(emailBase);
      const tempPassword = this.generateTempPassword();

      const authResult = await this.getAuthentikClient().registerUser(
        username,
        email,
        tempPassword,
        undefined,
        undefined,
      );

      if (!authResult.success || !authResult.user) {
        return { success: false, error: authResult.error || 'Failed to create Authentik user' };
      }

      const authentikId = this.extractAuthentikId(authResult.user);

      user = await this.userService.createUserProfile({
        authentikId,
        username,
        email,
        phone: normalizedPhone,
        metadata: {
          phone: normalizedPhone,
          authentikUserId: authentikId,
        },
      });

      isNewUser = true;
    }

    const sessionPayload = await this.createSessionTokens(
      user.id,
      'phone',
      ipAddress,
      userAgent,
    );

    return {
      success: true,
      isNewUser,
      authentikSub: user.authentikId,
      user,
      ...sessionPayload,
    };
  }

  private async createSessionTokens(
    userId: string,
    provider: string,
    ipAddress?: string,
    userAgent?: string,
  ) {
    const now = Math.floor(Date.now() / 1000);
    const accessTokenExpiresAt = new Date((now + this.expToSeconds(ACCESS_TOKEN_EXP)) * 1000);
    const refreshTokenExpiresAt = new Date((now + this.expToSeconds(REFRESH_TOKEN_EXP)) * 1000);

    const accessToken = jwt.sign({ sub: userId, provider }, JWT_SECRET as any, {
      expiresIn: ACCESS_TOKEN_EXP as any,
    });

    const refreshToken = jwt.sign({ sub: userId, tokenType: 'refresh' }, JWT_SECRET as any, {
      expiresIn: REFRESH_TOKEN_EXP as any,
    });

    const session = await this.sessionService.createSession(
      userId,
      accessToken,
      refreshToken,
      accessTokenExpiresAt,
      refreshTokenExpiresAt,
      ipAddress,
      userAgent,
      { provider },
    );

    await this.userService.updateLastLogin(userId);

    return {
      accessToken,
      refreshToken,
      accessTokenExpiresAt,
      refreshTokenExpiresAt,
      sessionId: session.id,
    };
  }

  private normalizePhone(phone: string): string {
    const trimmed = (phone || '').trim();
    const leadingPlus = trimmed.startsWith('+');
    const digits = trimmed.replace(/\D/g, '');
    if (!digits) return trimmed;
    return leadingPlus ? `+${digits}` : digits;
  }

  private buildPhoneUsername(phone: string): string {
    const digits = phone.replace(/\D/g, '');
    return `phone_${digits || 'user'}`;
  }

  private buildPhoneEmail(phone: string): string {
    const digits = phone.replace(/\D/g, '') || 'user';
    return `${digits}@phone.local`;
  }

  private async ensureUniqueUsername(base: string): Promise<string> {
    let candidate = base;
    let counter = 0;

    while (await this.userService.findByUsername(candidate)) {
      counter += 1;
      candidate = `${base}_${counter}`;
    }

    return candidate;
  }

  private async ensureUniqueEmail(base: string): Promise<string> {
    let candidate = base;
    let counter = 0;

    while (await this.userService.findByEmail(candidate)) {
      counter += 1;
      const [local, domain] = base.split('@');
      candidate = `${local}+${counter}@${domain}`;
    }

    return candidate;
  }

  private extractAuthentikId(user: any): string {
    return String(user?.pk ?? user?.id ?? user?.uuid ?? user?.uid ?? user?.sub ?? '');
  }

  private generateTempPassword(): string {
    return crypto.randomBytes(24).toString('hex');
  }

  private getAuthentikClient(): AuthentikClient {
    if (!this.authentikClient) {
      this.authentikClient = new AuthentikClient({
        baseUrl: this.requireEnv('AUTHENTIK_URL'),
        clientId: this.requireEnv('AUTHENTIK_CLIENT_ID'),
        clientSecret: this.requireEnv('AUTHENTIK_CLIENT_SECRET'),
        redirectUri: this.requireEnv('AUTHENTIK_REDIRECT_URI'),
        apiToken: process.env.AUTHENTIK_API_TOKEN,
      });
    }

    return this.authentikClient;
  }

  private requireEnv(name: string): string {
    const value = process.env[name];
    if (!value) {
      throw new Error(`Missing required environment variable: ${name}`);
    }
    return value;
  }

  private expToSeconds(exp: string): number {
    // Very small parser for values like '15m', '7d', '3600'
    if (/^\d+$/.test(exp)) return parseInt(exp, 10);
    const m = exp.match(/^(\d+)([smhd])$/);
    if (!m) return 0;
    const v = parseInt(m[1], 10);
    switch (m[2]) {
      case 's':
        return v;
      case 'm':
        return v * 60;
      case 'h':
        return v * 3600;
      case 'd':
        return v * 86400;
      default:
        return v;
    }
  }
}
