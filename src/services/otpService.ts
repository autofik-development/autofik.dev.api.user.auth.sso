import crypto from 'crypto';
import { Repository } from 'typeorm';
import { TelegramGatewayClient } from '../config/telegramGatewayConfig';
import { getRedisClient } from '../config/redisConfig';
import { AppDataSource } from '../database/config';
import { Channel, OtpVerification } from '../entities/userVerifyOtp';
import { AuthError } from '../utils/errors';

const OTP_TOKEN_TTL_MS = 30 * 60 * 1000; // 30 minutes for profile setup

export interface OtpRequestResult {
  requestId: string;
  expiresAt: Date;
}

export interface OtpVerifyResult {
  verified: boolean;
  error?: string;
  otpToken?: string; // generated after verified=true, valid for 30 min (profile setup window)
}

interface OtpRedisData {
  phone: string;
  userId?: string;
  channel: Channel;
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

export class OtpService {
  private repo: Repository<OtpVerification>;
  private gatewayClient?: TelegramGatewayClient;

  constructor() {
    this.repo = AppDataSource.getRepository(OtpVerification);
  }

  async requestOtp(phone: string, userId?: string): Promise<OtpRequestResult> {
    const ttl = this.getTtlSeconds();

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

  async verifyOtp(requestId: string, code: string): Promise<OtpVerifyResult> {
    const raw = await getRedisClient().get(`otp:${requestId}`);
    if (!raw) {
      return { verified: false, error: 'OTP request not found or expired' };
    }

    const data: OtpRedisData = JSON.parse(raw);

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

    return { verified: true, otpToken };
  }

  async linkToUser(otpToken: string, userId: string): Promise<void> {
    await this.repo.update({ otpToken }, { userId });
    await getRedisClient().set(`profile_setup:${userId}`, otpToken, 'EX', 1800);
  }

  async clearSetupToken(userId: string): Promise<void> {
    await getRedisClient().del(`profile_setup:${userId}`);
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

  private getTtlSeconds(): number {
    const value = parseInt(process.env.TELEGRAM_GATEWAY_TTL || '', 10);
    if (Number.isNaN(value)) return DEFAULT_TTL_SECONDS;
    return Math.min(MAX_TTL_SECONDS, Math.max(MIN_TTL_SECONDS, value));
  }
}
