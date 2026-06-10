// import crypto from 'crypto';
// import { Repository } from 'typeorm';
// import { AppDataSource } from '../database/config';
// import { TelegramLink } from '../entities/telegramLink';

// export class TelegramLinkService {
//   private repo: Repository<TelegramLink>;

//   constructor() {
//     this.repo = AppDataSource.getRepository(TelegramLink);
//   }

//   async createLinkToken(phoneRaw: string): Promise<TelegramLink> {
//     const phone = this.normalizePhone(phoneRaw);
//     const token = crypto.randomBytes(16).toString('hex');
//     const expiresAt = new Date(Date.now() + this.getExpiryMinutes() * 60 * 1000);

//     const link = this.repo.create({
//       phone,
//       linkToken: token,
//       expiresAt,
//       isVerified: false,
//     });

//     return await this.repo.save(link);
//   }

//   async confirmLinkToken(params: {
//     token: string;
//     telegramUserId: string;
//     telegramChatId: string;
//     telegramUsername?: string;
//   }): Promise<TelegramLink | null> {
//     const link = await this.repo.findOne({ where: { linkToken: params.token } });
//     if (!link) return null;

//     if (link.expiresAt.getTime() < Date.now()) {
//       return null;
//     }

//     link.telegramUserId = params.telegramUserId;
//     link.telegramChatId = params.telegramChatId;
//     link.telegramUsername = params.telegramUsername;
//     link.isVerified = true;
//     link.verifiedAt = new Date();

//     return await this.repo.save(link);
//   }

//   async getVerifiedLinkByPhone(phoneRaw: string): Promise<TelegramLink | null> {
//     const phone = this.normalizePhone(phoneRaw);
//     return await this.repo.findOne({
//       where: { phone, isVerified: true },
//       order: { verifiedAt: 'DESC' },
//     });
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
//     const value = parseInt(process.env.TELEGRAM_LINK_EXPIRES_MIN || '10', 10);
//     return Number.isNaN(value) || value <= 0 ? 10 : value;
//   }
// }
