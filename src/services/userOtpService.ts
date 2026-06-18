import crypto from 'crypto';
import { Repository } from 'typeorm';
import { PlasgateSmsClient } from '../config';
import { TelegramGatewayClient } from '../config';
import { getRedisClient } from '../config/redisConfig';
import { AppDataSource } from '../config';
import { OtpVerification } from '../entities';
import { AuthError } from '../utils/';
import { Channel } from '../enum';

const OTP_TOKEN_TTL_MS = 30 * 60 * 1000; // 30 minutes for profile setup

export interface OtpRequestResult {
  requestId: string;
  expiresAt: Date;
}

export interface SmsOtpRequestResult {
  expiresAt: Date;
}

export interface OtpVerifyResult {
  verified: boolean;
  error?: string;
  otpToken?: string; // generated after verified=true, valid for 30 min (profile setup window)
  channel?: Channel;
}

interface OtpRedisData {
  phone: string;
  userId?: string;
  channel: Channel;
  smsCode?: string; // present only when channel === OTP_SMS
}

const DEFAULT_TTL_SECONDS = 300;
const MIN_TTL_SECONDS = 30;
const MAX_TTL_SECONDS = 3600;
const OTP_CODE_LENGTH = 6;

const VERIFICATION_ERROR_MESSAGES: Record<string, string> = {
  code_invalid: 'Invalid verification code',
  code_max_attempts_exceeded: 'Too many attempts, request a new code',
  expired: 'OTP expired',
};

export class UserOtpService {
  private repo: Repository<OtpVerification>;
  private gatewayClient?: TelegramGatewayClient;
  private smsClient?: PlasgateSmsClient;

  constructor() {
    this.repo = AppDataSource.getRepository(OtpVerification);
  }

  async requestOtp(phone: string, userId?: string): Promise<OtpRequestResult> {
    const ttl = this.getTtlSeconds();

    const ability = await this.getGatewayClient().checkSendAbility(phone);

    if (ability.success) {
      try {
        return await this.requestViaTelegram(phone, userId, ttl);
      } catch {
        // Telegram send failed (out of budget, rate limited, etc.) — fall back to SMS
      }
    }

    return this.requestViaSms(phone, userId, ttl);
  }

  async verifyOtp(requestId: string, code: string): Promise<OtpVerifyResult> {
    const raw = await getRedisClient().get(`otp:${requestId}`);
    if (!raw) {
      return { verified: false, error: 'OTP request not found or expired' };
    }

    const data: OtpRedisData = JSON.parse(raw);

    if (data.channel === Channel.OTP_SMS) {
      if (!data.smsCode || data.smsCode !== code) {
        return { verified: false, error: 'Invalid verification code' };
      }
    } else {
      const status = await this.getGatewayClient().checkVerificationStatus(requestId, code);
      if (!status.success) {
        throw new AuthError('TELEGRAM_GATEWAY_ERROR', 502, status.error || 'Failed to verify code');
      }

      const verificationStatus = status.result.verification_status?.status;
      if (verificationStatus !== 'code_valid') {
        return {
          verified: false,
          error: VERIFICATION_ERROR_MESSAGES[verificationStatus || ''] || 'Verification failed',
        };
      }
    }

    // Delete from Redis — single-use, prevents replay attacks
    await getRedisClient().del(`otp:${requestId}`);

    // Generate a new token for the profile-setup window (30 min TTL)
    const otpToken = crypto.randomUUID();
    const otpTokenExp = new Date(Date.now() + OTP_TOKEN_TTL_MS);

    const record = this.repo.create({
      userId: data.userId,
      channel: data.channel,
      verified: true,
      otpToken,
      otpTokenExp,
    });
    await this.repo.save(record);

    return { verified: true, otpToken, channel: data.channel };
  }

  async linkToUser(otpToken: string, userId: string): Promise<void> {
    await this.repo.update({ otpToken }, { userId });
    await getRedisClient().set(`profile_setup:${userId}`, otpToken, 'EX', 1800);
  }

  async clearSetupToken(userId: string): Promise<void> {
    await getRedisClient().del(`profile_setup:${userId}`);
  }

  private async requestViaTelegram(
    phone: string,
    userId: string | undefined,
    ttl: number,
  ): Promise<OtpRequestResult> {
    const sent = await this.getGatewayClient().sendVerificationMessage({
      phone_number: phone,
      code_length: OTP_CODE_LENGTH,
      ttl,
    });

    if (!sent.success) {
      throw new AuthError(
        'TELEGRAM_GATEWAY_ERROR',
        502,
        sent.error || 'Failed to send verification code',
      );
    }

    const requestId = sent.result.request_id;
    const expiresAt = new Date(Date.now() + ttl * 1000);

    const data: OtpRedisData = { phone, userId, channel: Channel.OTP_TELEGRAM };
    await getRedisClient().set(`otp:${requestId}`, JSON.stringify(data), 'EX', ttl);

    return { requestId, expiresAt };
  }

  // Dedicated SMS path — stores by phone, no requestId needed
  async sendSmsOtp(phone: string, userId?: string): Promise<SmsOtpRequestResult> {
    const ttl = this.getTtlSeconds();
    const code = this.generateCode();
    const sent = await this.getSmsClient().sendOtp(phone, code);

    if (!sent.success) {
      throw new AuthError(
        'SMS_GATEWAY_ERROR',
        502,
        sent.error || 'Failed to send SMS verification code',
      );
    }

    const expiresAt = new Date(Date.now() + ttl * 1000);
    await getRedisClient().set(
      `sms_otp:${phone}`,
      JSON.stringify({ userId, smsCode: code }),
      'EX',
      ttl,
    );

    return { expiresAt };
  }

  async verifySmsOtp(phone: string, code: string): Promise<OtpVerifyResult> {
    const raw = await getRedisClient().get(`sms_otp:${phone}`);
    if (!raw) {
      return { verified: false, error: 'OTP request not found or expired' };
    }

    const data: { userId?: string; smsCode: string } = JSON.parse(raw);

    if (!data.smsCode || data.smsCode !== code) {
      return { verified: false, error: 'Invalid verification code' };
    }

    // Delete from Redis — single-use, prevents replay attacks
    await getRedisClient().del(`sms_otp:${phone}`);

    const otpToken = crypto.randomUUID();
    const otpTokenExp = new Date(Date.now() + OTP_TOKEN_TTL_MS);

    const record = this.repo.create({
      userId: data.userId,
      channel: Channel.OTP_SMS,
      verified: true,
      otpToken,
      otpTokenExp,
    });
    await this.repo.save(record);

    return { verified: true, otpToken, channel: Channel.OTP_SMS };
  }

  private async requestViaSms(
    phone: string,
    userId: string | undefined,
    ttl: number,
  ): Promise<OtpRequestResult> {
    const code = this.generateCode();
    const sent = await this.getSmsClient().sendOtp(phone, code);

    if (!sent.success) {
      throw new AuthError(
        'SMS_GATEWAY_ERROR',
        502,
        sent.error || 'Failed to send SMS verification code',
      );
    }

    const requestId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + ttl * 1000);

    const data: OtpRedisData = { phone, userId, channel: Channel.OTP_SMS, smsCode: code };
    await getRedisClient().set(`otp:${requestId}`, JSON.stringify(data), 'EX', ttl);

    return { requestId, expiresAt };
  }

  private generateCode(): string {
    // Use crypto for uniform distribution across 000000-999999
    const bytes = crypto.randomBytes(3);
    const num = bytes.readUIntBE(0, 3) % 1000000;
    return num.toString().padStart(6, '0');
  }

  private getGatewayClient(): TelegramGatewayClient {
    if (!this.gatewayClient) {
      const apiToken = process.env.TELEGRAM_GATEWAY_TOKEN;
      if (!apiToken) {
        throw new Error('Missing required environment variable: TELEGRAM_GATEWAY_TOKEN');
      }
      this.gatewayClient = new TelegramGatewayClient({ apiToken });
    }
    return this.gatewayClient;
  }

  private getSmsClient(): PlasgateSmsClient {
    if (!this.smsClient) {
      const privateKey = process.env.PLASGATE_PRIVATE_KEY;
      const secretKey = process.env.PLASGATE_SECRET_KEY;
      if (!privateKey || !secretKey) {
        throw new Error(
          'Missing required environment variables: PLASGATE_PRIVATE_KEY, PLASGATE_SECRET_KEY',
        );
      }
      this.smsClient = new PlasgateSmsClient({
        privateKey,
        secretKey,
        sender: process.env.PLASGATE_SENDER,
        baseUrl: process.env.PLASGATE_BASE_URL,
      });
    }
    return this.smsClient;
  }

  private getTtlSeconds(): number {
    const value = parseInt(process.env.TELEGRAM_GATEWAY_TTL || '', 10);
    if (Number.isNaN(value)) return DEFAULT_TTL_SECONDS;
    return Math.min(MAX_TTL_SECONDS, Math.max(MIN_TTL_SECONDS, value));
  }
}
