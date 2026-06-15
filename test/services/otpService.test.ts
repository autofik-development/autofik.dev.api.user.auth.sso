import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  mockRepo: {
    create: vi.fn((x: unknown) => x),
    save: vi.fn(async (x: unknown) => x),
    findOne: vi.fn(),
    update: vi.fn(),
  },
  mockRedis: {
    set: vi.fn(async () => 'OK'),
    get: vi.fn(async (): Promise<string | null> => null),
    del: vi.fn(async () => 1),
  },
  mockSendVerificationMessage: vi.fn(),
  mockCheckVerificationStatus: vi.fn(),
}));

vi.mock('../../src/database/config', () => ({
  AppDataSource: { getRepository: vi.fn(() => hoisted.mockRepo) },
}));

<<<<<<< HEAD
vi.mock('../../src/config/redisConfig', () => ({
  getRedisClient: vi.fn(() => hoisted.mockRedis),
}));

=======
>>>>>>> cf0de55 (clear test (#29))
vi.mock('../../src/config/telegramGatewayConfig', () => ({
  TelegramGatewayClient: vi.fn().mockImplementation(function () {
    return {
      sendVerificationMessage: hoisted.mockSendVerificationMessage,
      checkVerificationStatus: hoisted.mockCheckVerificationStatus,
    };
  }),
}));

import { Channel } from '../../src/entities/userVerifyOtp';
import { OtpService } from '../../src/services/otpService';

describe('OtpService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockRepo.create.mockImplementation((x: unknown) => x);
    hoisted.mockRepo.save.mockImplementation(async (x: unknown) => x);
    process.env.TELEGRAM_GATEWAY_TTL = '300';
  });

  describe('requestOtp', () => {
    it('throws an AuthError when the gateway fails to send', async () => {
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: false,
        error: 'PHONE_NUMBER_INVALID',
      });

      const service = new OtpService();
      await expect(service.requestOtp('+15551234567')).rejects.toMatchObject({
        code: 'TELEGRAM_GATEWAY_ERROR',
        statusCode: 502,
        message: 'PHONE_NUMBER_INVALID',
      });
    });

    it('stores OTP state in Redis and returns the gateway request id', async () => {
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: true,
        result: { request_id: 'req_123', phone_number: '+15551234567' },
      });

      const service = new OtpService();
      const result = await service.requestOtp('+15551234567', 'user-1');

      expect(result.requestId).toBe('req_123');
      expect(result.expiresAt.getTime()).toBeGreaterThan(Date.now());
      expect(hoisted.mockRedis.set).toHaveBeenCalledWith(
        'otp:req_123',
        expect.stringContaining('+15551234567'),
        'EX',
        300,
      );
      expect(hoisted.mockRepo.save).not.toHaveBeenCalled();
    });

    it('clamps TELEGRAM_GATEWAY_TTL to the 30-3600 second range', async () => {
      process.env.TELEGRAM_GATEWAY_TTL = '10';
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: true,
        result: { request_id: 'req_low', phone_number: '+15551234567' },
      });

      const service = new OtpService();
      await service.requestOtp('+15551234567');

      expect(hoisted.mockSendVerificationMessage).toHaveBeenCalledWith(
        expect.objectContaining({ ttl: 30 }),
      );
      expect(hoisted.mockRedis.set).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        'EX',
        30,
      );
    });
  });

  describe('verifyOtp', () => {
    it('returns an error when the request id is not in Redis (not found or expired)', async () => {
      hoisted.mockRedis.get.mockResolvedValue(null);

      const service = new OtpService();
      const result = await service.verifyOtp('req_missing', '123456');

      expect(result).toEqual({ verified: false, error: 'OTP request not found or expired' });
      expect(hoisted.mockCheckVerificationStatus).not.toHaveBeenCalled();
    });

    it('throws an AuthError when the gateway check fails', async () => {
      hoisted.mockRedis.get.mockResolvedValue(
        JSON.stringify({ phone: '+15551234567', channel: Channel.OTP_TELEGRAM }),
      );
      hoisted.mockCheckVerificationStatus.mockResolvedValue({
        success: false,
        error: 'REQUEST_NOT_FOUND',
      });

      const service = new OtpService();
      await expect(service.verifyOtp('req_1', '123456')).rejects.toMatchObject({
        code: 'TELEGRAM_GATEWAY_ERROR',
        statusCode: 502,
        message: 'REQUEST_NOT_FOUND',
      });
    });

    it('maps a non-valid verification status to a friendly error', async () => {
      hoisted.mockRedis.get.mockResolvedValue(
        JSON.stringify({ phone: '+15551234567', channel: Channel.OTP_TELEGRAM }),
      );
      hoisted.mockCheckVerificationStatus.mockResolvedValue({
        success: true,
        result: { verification_status: { status: 'code_invalid', updated_at: 0 } },
      });

      const service = new OtpService();
      const result = await service.verifyOtp('req_1', '000000');

      expect(result).toEqual({ verified: false, error: 'Invalid verification code' });
      expect(hoisted.mockRedis.del).not.toHaveBeenCalled();
    });

    it('deletes the Redis key, writes an audit record with a new token (not requestId), and returns verified on code_valid', async () => {
      hoisted.mockRedis.get.mockResolvedValue(
        JSON.stringify({ phone: '+15551234567', userId: 'user-1', channel: Channel.OTP_TELEGRAM }),
      );
      hoisted.mockCheckVerificationStatus.mockResolvedValue({
        success: true,
        result: { verification_status: { status: 'code_valid', updated_at: 0 } },
      });

      const service = new OtpService();
      const before = Date.now();
      const result = await service.verifyOtp('req_1', '123456');

      expect(result.verified).toBe(true);
      expect(result.otpToken).toBeTypeOf('string');
      expect(result.otpToken).not.toBe('req_1'); // must NOT be the gateway requestId
      expect(hoisted.mockRedis.del).toHaveBeenCalledWith('otp:req_1');
      expect(hoisted.mockRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-1',
          channel: Channel.OTP_TELEGRAM,
          verified: true,
          otpToken: result.otpToken,                           // generated UUID
          otpTokenExp: expect.any(Date),
        }),
      );
      // otpTokenExp must be ~30 min from now
      const created = (hoisted.mockRepo.create.mock.calls[0][0] as any);
      const expMs = created.otpTokenExp.getTime() - before;
      expect(expMs).toBeGreaterThan(29 * 60 * 1000);
      expect(expMs).toBeLessThanOrEqual(30 * 60 * 1000 + 1000);
      expect(hoisted.mockRepo.save).toHaveBeenCalled();
    });
  });

  describe('linkToUser', () => {
    it('updates the audit record and stores the setup token in Redis', async () => {
      const service = new OtpService();
      await service.linkToUser('otp-token-uuid', 'user-1');

      expect(hoisted.mockRepo.update).toHaveBeenCalledWith(
        { otpToken: 'otp-token-uuid' },
        { userId: 'user-1' },
      );
      expect(hoisted.mockRedis.set).toHaveBeenCalledWith(
        'profile_setup:user-1',
        'otp-token-uuid',
        'EX',
        1800,
      );
    });
  });

  describe('clearSetupToken', () => {
    it('deletes the profile_setup Redis key for the given user', async () => {
      const service = new OtpService();
      await service.clearSetupToken('user-1');

      expect(hoisted.mockRedis.del).toHaveBeenCalledWith('profile_setup:user-1');
    });
  });
});
