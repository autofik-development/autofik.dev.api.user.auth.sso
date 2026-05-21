import jwt from 'jsonwebtoken';
import { UserService } from './UserService';
import { SessionService } from './SessionService';
import { UserAuthRepository } from '../repositories/userAuthRepository';

const ACCESS_TOKEN_EXP = process.env.ACCESS_TOKEN_EXP || '15m';
const REFRESH_TOKEN_EXP = process.env.REFRESH_TOKEN_EXP || '7d';
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret';

export class UserAuthService {
  private userService: UserService;
  private sessionService: SessionService;
  private userAuthRepository: UserAuthRepository;

  constructor() {
    this.userService = new UserService();
    this.sessionService = new SessionService();
    this.userAuthRepository = new UserAuthRepository();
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

      user = await this.userService.createUserProfile(
        `telegram:${providerUserId}`,
        usernameBase,
        email,
        telegramPayload.first_name,
        telegramPayload.last_name,
        { avatar: telegramPayload.photo_url },
      );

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

    // Generate tokens
    const now = Math.floor(Date.now() / 1000);
    const accessTokenExpiresAt = new Date((now + this.expToSeconds(ACCESS_TOKEN_EXP)) * 1000);
    const refreshTokenExpiresAt = new Date((now + this.expToSeconds(REFRESH_TOKEN_EXP)) * 1000);

    const accessToken = jwt.sign({ sub: user.id, provider: 'telegram' }, JWT_SECRET as any, {
      expiresIn: ACCESS_TOKEN_EXP as any,
    });

    const refreshToken = jwt.sign({ sub: user.id, tokenType: 'refresh' }, JWT_SECRET as any, {
      expiresIn: REFRESH_TOKEN_EXP as any,
    });

    // Create session record
    const session = await this.sessionService.createSession(
      user.id,
      accessToken,
      refreshToken,
      accessTokenExpiresAt,
      refreshTokenExpiresAt,
      ipAddress,
      userAgent,
      { provider: 'telegram' },
    );

    // Update last login
    await this.userService.updateLastLogin(user.id);

    return {
      user,
      accessToken,
      refreshToken,
      accessTokenExpiresAt,
      refreshTokenExpiresAt,
      sessionId: session.id,
    };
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
