// import crypto from 'crypto';
// import { Repository } from 'typeorm';
// import { AppDataSource } from '../database/config';
// import { OtpVerification } from '../entities/verifyOtp';
// import { TelegramOtpService } from './telegramOtpService';

// export interface OtpRequestResult {
//   success: boolean;
//   requestId?: string;
//   expiresAt?: Date;
//   cooldownSeconds?: number;
//   debugCode?: string;
//   error?: string;
// }

// export interface OtpVerifyResult {
//   success: boolean;
//   error?: string;
// }

// export class OtpService {
//   private repo: Repository<OtpVerification>;
//   private telegramOtpService: TelegramOtpService;

//   constructor() {
//     this.repo = AppDataSource.getRepository(OtpVerification);
//     this.telegramOtpService = new TelegramOtpService();
//   }

//   async requestOtp(
//     phoneRaw: string,
//     purpose: string = 'login',
//     ipAddress?: string,
//     userAgent?: string,
//     telegramChatId?: string | number,
//     delivery: 'auto' | 'sms' | 'telegram' = 'auto',
//   ): Promise<OtpRequestResult> {
//     const phone = this.normalizePhone(phoneRaw);

//     if (!phone) {
//       return { success: false, error: 'Invalid phone number' };
//     }

//     const cooldownSeconds = this.getCooldownSeconds();
//     const existing = await this.repo.findOne({
//       where: { phone, purpose },
//       order: { createdAt: 'DESC' },
//     });

//     if (existing && !existing.usedAt) {
//       const elapsed = (Date.now() - existing.createdAt.getTime()) / 1000;
//       if (elapsed < cooldownSeconds) {
//         return {
//           success: false,
//           cooldownSeconds: Math.ceil(cooldownSeconds - elapsed),
//           error: 'OTP recently sent. Please wait before requesting again.',
//         };
//       }
//     }

//     const code = this.getOtpCode();
//     const expiresAt = new Date(Date.now() + this.getExpiryMinutes() * 60 * 1000);

//     const record = this.repo.create({
//       phone,
//       purpose,
//       codeHash: this.hashOtp(phone, code),
//       expiresAt,
//       ipAddress,
//       userAgent,
//     });

//     const saved = await this.repo.save(record);

//     // Delivery selection:
//     // - `delivery=telegram` => always try Telegram (chatId may come from env fallback)
//     // - `delivery=auto` => use `OTP_DELIVERY` env (sms|telegram). If it's `telegram`,
//     //   we use chatId from request or `TELEGRAM_OTP_DEFAULT_CHAT_ID`.
//     // - `delivery=sms` => always SMS
//     const envDeliveryRaw = process.env.OTP_DELIVERY;
//     const envDelivery = envDeliveryRaw === 'telegram' || envDeliveryRaw === 'sms' ? envDeliveryRaw : undefined;

//     const useTelegram =
//       delivery === 'telegram' ||
//       (delivery === 'auto' ? envDelivery === 'telegram' : false) ||
//       (delivery === 'auto' && telegramChatId !== undefined && telegramChatId !== null);

//     if (useTelegram) {
//       const botToken = process.env.TELEGRAM_BOT_TOKEN;
//       if (!botToken) {
//         return { success: false, error: 'Server missing TELEGRAM_BOT_TOKEN' };
//       }

//       const defaultChatId = process.env.TELEGRAM_OTP_DEFAULT_CHAT_ID;
//       const effectiveChatId =
//         telegramChatId !== undefined && telegramChatId !== null && telegramChatId !== ''
//           ? telegramChatId
//           : defaultChatId;

//       if (effectiveChatId === undefined || effectiveChatId === null || effectiveChatId === '') {
//         return {
//           success: false,
//           error: 'telegramChatId is required for telegram OTP delivery (or set TELEGRAM_OTP_DEFAULT_CHAT_ID)',
//         };
//       }

//       await this.telegramOtpService.sendOtp({
//         botToken,
//         chatId: effectiveChatId,
//         code,
//         phone,
//         purpose,
//       });
//     } else {
//       // This will be handled by the Telegram OTP service if delivery is telegram, so we only send SMS if not using Telegram
//     }

//     return {
//       success: true,
//       requestId: saved.id,
//       expiresAt: saved.expiresAt,
//       debugCode: process.env.OTP_DEBUG === 'true' ? code : undefined,
//     };
//   }

//   async verifyOtp(
//     phoneRaw: string,
//     code: string,
//     requestId: string,
//     purpose: string = 'login',
//   ): Promise<OtpVerifyResult> {
//     const phone = this.normalizePhone(phoneRaw);

//     if (!phone) {
//       return { success: false, error: 'Invalid phone number' };
//     }

//     if (!this.isUuid(requestId)) {
//       return { success: false, error: 'Invalid requestId' };
//     }

//     const record = await this.repo.findOne({
//       where: { id: requestId, phone, purpose },
//     });

//     if (!record) {
//       return { success: false, error: 'OTP request not found' };
//     }

//     if (record.usedAt) {
//       return { success: false, error: 'OTP already used' };
//     }

//     if (record.expiresAt.getTime() < Date.now()) {
//       return { success: false, error: 'OTP expired' };
//     }

//     const maxAttempts = this.getMaxAttempts();
//     if (record.failedAttempts >= maxAttempts) {
//       return { success: false, error: 'Too many attempts' };
//     }

//     const expectedHash = this.hashOtp(phone, code);
//     if (expectedHash !== record.codeHash) {
//       record.failedAttempts += 1;
//       await this.repo.save(record);
//       return { success: false, error: 'Invalid OTP' };
//     }

//     record.usedAt = new Date();
//     await this.repo.save(record);

//     return { success: true };
//   }

//   private isUuid(value: string): boolean {
//     return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
//       value,
//     );
//   }

//   private getOtpCode(): string {
//     const fixed = process.env.OTP_FIXED_CODE;
//     if (fixed && /^\d{4,8}$/.test(fixed)) {
//       return fixed;
//     }

//     const value = crypto.randomInt(0, 1000000);
//     return value.toString().padStart(6, '0');
//   }

//   private hashOtp(phone: string, code: string): string {
//     const secret = process.env.OTP_HASH_SECRET || 'otp-secret';
//     return crypto.createHash('sha256').update(`${secret}:${phone}:${code}`).digest('hex');
//   }

//   private normalizePhone(phone: string): string {
//     const trimmed = (phone || '').trim();
//     if (!trimmed) return '';

//     const leadingPlus = trimmed.startsWith('+');
//     const digits = trimmed.replace(/\D/g, '');
//     if (digits.length < 6) return '';

//     return leadingPlus ? `+${digits}` : digits;
//   }

//   private getExpiryMinutes(): number {
//     const value = parseInt(process.env.OTP_EXPIRES_MIN || '5', 10);
//     return Number.isNaN(value) || value <= 0 ? 5 : value;
//   }

//   private getCooldownSeconds(): number {
//     const value = parseInt(process.env.OTP_RESEND_COOLDOWN_SEC || '60', 10);
//     return Number.isNaN(value) || value < 0 ? 60 : value;
//   }

//   private getMaxAttempts(): number {
//     const value = parseInt(process.env.OTP_MAX_ATTEMPTS || '5', 10);
//     return Number.isNaN(value) || value <= 0 ? 5 : value;
//   }
// }
