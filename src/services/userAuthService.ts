// import crypto from 'crypto';
// import jwt from 'jsonwebtoken';
// import { UserService } from './userService';
// import { SessionService } from './sessionService';
// import { AuthIdentityRepository } from '../repositories/userAuthRepository';
// import { AuthentikClient } from '../config/authentikConfigs';
// import { OtpService } from './otpService';
// import { User } from '../entities/user';
// import { AuthProvider } from '../entities/authIdentity';
// import { TelegramLinkService } from './telegramLinkService';
// import { verifyTelegramLoginPayload } from '../utils/telegramAuth';
// import { AuthError } from '../utils/errors';

// const ACCESS_TOKEN_EXP = process.env.ACCESS_TOKEN_EXP || '15m';
// const REFRESH_TOKEN_EXP = process.env.REFRESH_TOKEN_EXP || '7d';
// const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret';

// export interface OtpLoginResult {
//   success: boolean;
//   error?: string;
//   isNewUser?: boolean;
//   authentikSub?: string;
//   user?: User;
//   accessToken?: string;
//   refreshToken?: string;
//   accessTokenExpiresAt?: Date;
//   refreshTokenExpiresAt?: Date;
//   sessionId?: string;
// }

// export interface TelegramLoginResult {
//   isNewUser: boolean;
//   authentikSub: string;
//   user: User;
//   accessToken: string;
//   refreshToken: string;
//   accessTokenExpiresAt: Date;
//   refreshTokenExpiresAt: Date;
//   sessionId: string;
// }

// export class UserAuthService {
//   private userService: UserService;
//   private sessionService: SessionService;
//   private authIdentityRepository: AuthIdentityRepository;
//   private otpService: OtpService;
//   private telegramLinkService: TelegramLinkService;
//   private authentikClient?: AuthentikClient;

//   constructor() {
//     this.userService = new UserService();
//     this.sessionService = new SessionService();
//     this.authIdentityRepository = new AuthIdentityRepository();
//     this.otpService = new OtpService();
//     this.telegramLinkService = new TelegramLinkService();
//   }

//   /**
//    * Login or register user via Telegram Login Widget payload.
//    * Provisions/links user in Authentik (same as OTP) and returns app JWTs.
//    */
//   async loginWithTelegram(
//     telegramPayload: any,
//     ipAddress?: string,
//     userAgent?: string,
//   ): Promise<TelegramLoginResult> {
//     const botToken = process.env.TELEGRAM_BOT_TOKEN;
//     if (!botToken) {
//       throw new AuthError(
//         'TELEGRAM_BOT_TOKEN_MISSING',
//         500,
//         'Server missing TELEGRAM_BOT_TOKEN configuration',
//       );
//     }

//     const maxAgeRaw = process.env.TELEGRAM_LOGIN_MAX_AGE_SECONDS;
//     const maxAgeSeconds = maxAgeRaw ? Number(maxAgeRaw) : undefined;

//     const { normalized } = verifyTelegramLoginPayload(telegramPayload, botToken, {
//       maxAgeSeconds: Number.isFinite(maxAgeSeconds) ? maxAgeSeconds : undefined,
//     });

//     const provider = AuthProvider.TELEGRAM;
//     const providerUserId = String(normalized.id || '');
//     if (!providerUserId) {
//       throw new AuthError('TELEGRAM_MISSING_ID', 400, 'Telegram payload missing id');
//     }

//     const usernameBase = normalized.username || `tg_${providerUserId}`;
//     const emailBase = normalized.email || `${providerUserId}@telegram.local`;

//     let mapping = await this.authIdentityRepository.findByProvider(provider, providerUserId);
//     let user = mapping?.user || null;
//     let isNewUser = false;

//     if (!user) {
//       const username = await this.ensureUniqueUsername(usernameBase);
//       const email = await this.ensureUniqueEmail(emailBase);
//       const tempPassword = this.generateTempPassword();

//       const authResult = await this.getAuthentikClient().registerUser(
//         username,
//         email,
//         tempPassword,
//         normalized.first_name,
//         normalized.last_name,
//       );

//       if (!authResult.success || !authResult.user) {
//         throw new AuthError(
//           'AUTHENTIK_PROVISION_FAILED',
//           503,
//           authResult.error || 'Failed to create Authentik user',
//         );
//       }

//       const authentikId = this.extractAuthentikId(authResult.user);
//       if (!authentikId) {
//         throw new AuthError(
//           'AUTHENTIK_PROVISION_FAILED',
//           503,
//           'Authentik user created but id could not be extracted',
//         );
//       }

//       user = await this.userService.createUserWithProfile({
//         authentikUserId: authentikId,
//         username,
//         email,
//         firstName: normalized.first_name,
//         lastName: normalized.last_name,
//         profileImage: normalized.photo_url,
//       });

//       await this.authIdentityRepository.create({
//         provider,
//         providerUserId,
//         userId: user.id,
//         providerUsername: normalized.username,
//         isVerified: true,
//       });

//       isNewUser = true;
//     } else {
//       await this.authIdentityRepository.createOrUpdate(provider, providerUserId, {
//         providerUsername: normalized.username,
//         isVerified: true,
//         userId: user.id,
//       });

//       if (user.authentikUserId && user.authentikUserId.startsWith('telegram:')) {
//         const username = await this.ensureUniqueUsername(usernameBase);
//         const email = await this.ensureUniqueEmail(emailBase);
//         const tempPassword = this.generateTempPassword();

//         const authResult = await this.getAuthentikClient().registerUser(
//           username,
//           email,
//           tempPassword,
//           normalized.first_name,
//           normalized.last_name,
//         );

//         if (authResult.success && authResult.user) {
//           const authentikId = this.extractAuthentikId(authResult.user);
//           if (authentikId) {
//             await this.userService.updateUser(user.id, { authentikUserId: authentikId });
//             await this.userService.updateUserProfile(user.id, {
//               firstName: normalized.first_name || user.profile?.firstName,
//               lastName: normalized.last_name || user.profile?.lastName,
//               profileImage: normalized.photo_url || user.profile?.profileImage,
//             });
//             const refreshed = await this.userService.findById(user.id);
//             if (refreshed) user = refreshed;
//           }
//         }
//       }
//     }

//     const sessionPayload = await this.createSessionTokens(
//       user.id,
//       'telegram',
//       ipAddress,
//       userAgent,
//     );

//     return {
//       isNewUser,
//       authentikSub: user.authentikUserId || '',
//       user,
//       ...sessionPayload,
//     };
//   }

//   async requestOtp(
//     phone: string,
//     ipAddress?: string,
//     userAgent?: string,
//     telegramChatId?: string | number,
//     delivery: 'auto' | 'sms' | 'telegram' = 'auto',
//   ) {
//     return await this.otpService.requestOtp(
//       phone,
//       'login',
//       ipAddress,
//       userAgent,
//       telegramChatId,
//       delivery,
//     );
//   }

//   async verifyOtp(
//     phone: string,
//     code: string,
//     requestId: string,
//     ipAddress?: string,
//     userAgent?: string,
//   ): Promise<OtpLoginResult> {
//     const verification = await this.otpService.verifyOtp(phone, code, requestId, 'login');
//     if (!verification.success) {
//       return verification;
//     }

//     const normalizedPhone = this.normalizePhone(phone);
//     let user = await this.userService.findByPhone(normalizedPhone);
//     let isNewUser = false;

//     if (!user) {
//       const usernameBase = this.buildPhoneUsername(normalizedPhone);
//       const username = await this.ensureUniqueUsername(usernameBase);
//       const emailBase = this.buildPhoneEmail(normalizedPhone);
//       const email = await this.ensureUniqueEmail(emailBase);
//       const tempPassword = this.generateTempPassword();

//       const authResult = await this.getAuthentikClient().registerUser(
//         username,
//         email,
//         tempPassword,
//         undefined,
//         undefined,
//       );

//       if (!authResult.success || !authResult.user) {
//         return { success: false, error: authResult.error || 'Failed to create Authentik user' };
//       }

//       const authentikId = this.extractAuthentikId(authResult.user);

//       user = await this.userService.createUserWithProfile({
//         authentikUserId: authentikId,
//         username,
//         email,
//         phoneNumber: normalizedPhone,
//       });

//       isNewUser = true;
//     }

//     const linked = await this.telegramLinkService.getVerifiedLinkByPhone(normalizedPhone);
//     if (linked?.telegramUserId) {
//       await this.authIdentityRepository.createOrUpdate(
//         AuthProvider.TELEGRAM,
//         linked.telegramUserId,
//         {
//           userId: user.id,
//           providerChatId: linked.telegramChatId,
//           providerUsername: linked.telegramUsername,
//           isVerified: true,
//         },
//       );
//     }

//     const sessionPayload = await this.createSessionTokens(
//       user.id,
//       'phone',
//       ipAddress,
//       userAgent,
//     );

//     return {
//       success: true,
//       isNewUser,
//       authentikSub: user.authentikUserId || '',
//       user,
//       ...sessionPayload,
//     };
//   }

//   private async createSessionTokens(
//     userId: string,
//     provider: string,
//     ipAddress?: string,
//     userAgent?: string,
//   ) {
//     const now = Math.floor(Date.now() / 1000);
//     const accessTokenExpiresAt = new Date((now + this.expToSeconds(ACCESS_TOKEN_EXP)) * 1000);
//     const refreshTokenExpiresAt = new Date((now + this.expToSeconds(REFRESH_TOKEN_EXP)) * 1000);

//     const accessToken = jwt.sign({ sub: userId, provider }, JWT_SECRET as any, {
//       expiresIn: ACCESS_TOKEN_EXP as any,
//     });

//     const refreshToken = jwt.sign({ sub: userId, tokenType: 'refresh' }, JWT_SECRET as any, {
//       expiresIn: REFRESH_TOKEN_EXP as any,
//     });

//     const session = await this.sessionService.createSession(
//       userId,
//       accessToken,
//       refreshToken,
//       accessTokenExpiresAt,
//       refreshTokenExpiresAt,
//       ipAddress,
//       userAgent,
//       { provider },
//     );

//     await this.userService.updateLastLogin(userId);

//     return {
//       accessToken,
//       refreshToken,
//       accessTokenExpiresAt,
//       refreshTokenExpiresAt,
//       sessionId: session.id,
//     };
//   }

//   private normalizePhone(phone: string): string {
//     const trimmed = (phone || '').trim();
//     const leadingPlus = trimmed.startsWith('+');
//     const digits = trimmed.replace(/\D/g, '');
//     if (!digits) return trimmed;
//     return leadingPlus ? `+${digits}` : digits;
//   }

//   private buildPhoneUsername(phone: string): string {
//     const digits = phone.replace(/\D/g, '');
//     return `phone_${digits || 'user'}`;
//   }

//   private buildPhoneEmail(phone: string): string {
//     const digits = phone.replace(/\D/g, '') || 'user';
//     return `${digits}@phone.local`;
//   }

//   private async ensureUniqueUsername(base: string): Promise<string> {
//     let candidate = base;
//     let counter = 0;

//     while (await this.userService.findByUsername(candidate)) {
//       counter += 1;
//       candidate = `${base}_${counter}`;
//     }

//     return candidate;
//   }

//   private async ensureUniqueEmail(base: string): Promise<string> {
//     let candidate = base;
//     let counter = 0;

//     while (await this.userService.findByEmail(candidate)) {
//       counter += 1;
//       const [local, domain] = base.split('@');
//       candidate = `${local}+${counter}@${domain}`;
//     }

//     return candidate;
//   }

//   private extractAuthentikId(user: any): string {
//     return String(user?.pk ?? user?.id ?? user?.uuid ?? user?.uid ?? user?.sub ?? '');
//   }

//   private generateTempPassword(): string {
//     return crypto.randomBytes(24).toString('hex');
//   }

//   private getAuthentikClient(): AuthentikClient {
//     if (!this.authentikClient) {
//       this.authentikClient = new AuthentikClient({
//         baseUrl: this.requireEnv('AUTHENTIK_URL'),
//         clientId: this.requireEnv('AUTHENTIK_CLIENT_ID'),
//         clientSecret: this.requireEnv('AUTHENTIK_CLIENT_SECRET'),
//         redirectUri: this.requireEnv('AUTHENTIK_REDIRECT_URI'),
//         apiToken: this.requireEnv('AUTHENTIK_API_TOKEN'),
//       });
//     }

//     return this.authentikClient;
//   }

//   private requireEnv(name: string): string {
//     const value = process.env[name];
//     if (!value) {
//       throw new Error(`Missing required environment variable: ${name}`);
//     }
//     return value;
//   }

//   private expToSeconds(exp: string): number {
//     // Very small parser for values like '15m', '7d', '3600'
//     if (/^\d+$/.test(exp)) return parseInt(exp, 10);
//     const m = exp.match(/^(\d+)([smhd])$/);
//     if (!m) return 0;
//     const v = parseInt(m[1], 10);
//     switch (m[2]) {
//       case 's':
//         return v;
//       case 'm':
//         return v * 60;
//       case 'h':
//         return v * 3600;
//       case 'd':
//         return v * 86400;
//       default:
//         return v;
//     }
//   }
// }
