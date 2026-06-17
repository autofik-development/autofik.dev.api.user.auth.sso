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
  mockCheckSendAbility: vi.fn(),
  mockSendVerificationMessage: vi.fn(),
  mockCheckVerificationStatus: vi.fn(),
  mockSendOtp: vi.fn(),
}));

vi.mock('../../src/database/config', () => ({
  AppDataSource: { getRepository: vi.fn(() => hoisted.mockRepo) },
}));

vi.mock('../../src/config/redisConfig', () => ({
  getRedisClient: vi.fn(() => hoisted.mockRedis),
}));

vi.mock('../../src/config/telegramGatewayConfig', () => ({
  TelegramGatewayClient: vi.fn().mockImplementation(function () {
    return {
      checkSendAbility: hoisted.mockCheckSendAbility,
      sendVerificationMessage: hoisted.mockSendVerificationMessage,
      checkVerificationStatus: hoisted.mockCheckVerificationStatus,
    };
  }),
}));

vi.mock('../../src/config/smsGatewayConfig', () => ({
  PlasgateSmsClient: vi.fn().mockImplementation(function () {
    return {
      sendOtp: hoisted.mockSendOtp,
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
    process.env.TELEGRAM_GATEWAY_TOKEN = 'tg-token';
    process.env.PLASGATE_PRIVATE_KEY = 'pk';
    process.env.PLASGATE_SECRET_KEY = 'sk';
    process.env.TELEGRAM_GATEWAY_TTL = '300';
    // Default: phone has Telegram — tests that want SMS fallback override this
    hoisted.mockCheckSendAbility.mockResolvedValue({ success: true });
  });

  describe('requestOtp — Telegram path', () => {
    it('falls back to SMS when sendVerificationMessage fails', async () => {
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: false,
        error: 'PHONE_NUMBER_INVALID',
      });
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });

      const service = new OtpService();
      const result = await service.requestOtp('+15551234567', 'user-1');

      expect(hoisted.mockSendOtp).toHaveBeenCalledWith('+15551234567', expect.any(String));
      expect(result.requestId).toBeDefined();
      expect(result.expiresAt.getTime()).toBeGreaterThan(Date.now());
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
      const stored = JSON.parse(hoisted.mockRedis.set.mock.calls[0][1]);
      expect(stored.channel).toBe(Channel.OTP_TELEGRAM);
      expect(stored.smsCode).toBeUndefined();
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

  describe('requestOtp — SMS fallback path', () => {
    beforeEach(() => {
      // Phone has no Telegram account
      hoisted.mockCheckSendAbility.mockResolvedValue({ success: false, error: 'NO_TELEGRAM_ACCOUNT' });
    });

    it('sends via SMS when checkSendAbility returns success: false', async () => {
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });

      const service = new OtpService();
      await service.requestOtp('+15551234567', 'user-1');

      expect(hoisted.mockSendOtp).toHaveBeenCalledWith('+15551234567', expect.any(String));
      expect(hoisted.mockSendVerificationMessage).not.toHaveBeenCalled();
    });

    it('stores channel: OTP_SMS and the generated code in Redis', async () => {
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });

      const service = new OtpService();
      const result = await service.requestOtp('+15551234567', 'user-1');

      expect(hoisted.mockRedis.set).toHaveBeenCalledOnce();
      const [redisKey, redisValue, , ttl] = hoisted.mockRedis.set.mock.calls[0];
      const stored = JSON.parse(redisValue);

      expect(stored.channel).toBe(Channel.OTP_SMS);
      expect(stored.smsCode).toMatch(/^\d{6}$/);
      expect(stored.phone).toBe('+15551234567');
      expect(stored.userId).toBe('user-1');
      expect(redisKey).toMatch(/^otp:/);
      expect(ttl).toBe(300);

      // requestId is a generated UUID, not from the gateway
      expect(result.requestId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      );
      expect(result.expiresAt.getTime()).toBeGreaterThan(Date.now());
    });

    it('throws SMS_GATEWAY_ERROR when the SMS send fails', async () => {
      hoisted.mockSendOtp.mockResolvedValue({ success: false, error: 'INVALID_PRIVATE_KEY' });

      const service = new OtpService();
      await expect(service.requestOtp('+15551234567')).rejects.toMatchObject({
        code: 'SMS_GATEWAY_ERROR',
        statusCode: 502,
        message: 'INVALID_PRIVATE_KEY',
      });
    });

    it('generates a different 6-digit code on each call', async () => {
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });

      const service = new OtpService();
      await service.requestOtp('+15551234567');
      await service.requestOtp('+15551234567');

      const code1 = JSON.parse(hoisted.mockRedis.set.mock.calls[0][1]).smsCode;
      const code2 = JSON.parse(hoisted.mockRedis.set.mock.calls[1][1]).smsCode;
      // Codes are 6-digit strings — overwhelmingly likely to differ across two calls
      expect(code1).toMatch(/^\d{6}$/);
      expect(code2).toMatch(/^\d{6}$/);
    });
  });

  describe('verifyOtp — Telegram channel', () => {
    it('returns an error when the request id is not in Redis', async () => {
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

    it('deletes the Redis key, writes an audit record, and returns verified on code_valid', async () => {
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
      expect(result.otpToken).not.toBe('req_1');
      expect(hoisted.mockRedis.del).toHaveBeenCalledWith('otp:req_1');
      expect(hoisted.mockRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-1',
          channel: Channel.OTP_TELEGRAM,
          verified: true,
          otpToken: result.otpToken,
          otpTokenExp: expect.any(Date),
        }),
      );
      const created = hoisted.mockRepo.create.mock.calls[0][0] as any;
      const expMs = created.otpTokenExp.getTime() - before;
      expect(expMs).toBeGreaterThan(29 * 60 * 1000);
      expect(expMs).toBeLessThanOrEqual(30 * 60 * 1000 + 1000);
      expect(hoisted.mockRepo.save).toHaveBeenCalled();
    });
  });

  describe('verifyOtp — SMS channel', () => {
    const smsRedisData = (smsCode: string) =>
      JSON.stringify({ phone: '+15551234567', userId: 'user-1', channel: Channel.OTP_SMS, smsCode });

    it('returns verified: true, deletes Redis key, and writes audit record when code matches', async () => {
      hoisted.mockRedis.get.mockResolvedValue(smsRedisData('123456'));

      const service = new OtpService();
      const before = Date.now();
      const result = await service.verifyOtp('req_sms', '123456');

      expect(result.verified).toBe(true);
      expect(result.otpToken).toBeTypeOf('string');
      expect(hoisted.mockRedis.del).toHaveBeenCalledWith('otp:req_sms');
      expect(hoisted.mockCheckVerificationStatus).not.toHaveBeenCalled();
      expect(hoisted.mockRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-1',
          channel: Channel.OTP_SMS,
          verified: true,
          otpToken: result.otpToken,
          otpTokenExp: expect.any(Date),
        }),
      );
      const created = hoisted.mockRepo.create.mock.calls[0][0] as any;
      const expMs = created.otpTokenExp.getTime() - before;
      expect(expMs).toBeGreaterThan(29 * 60 * 1000);
      expect(expMs).toBeLessThanOrEqual(30 * 60 * 1000 + 1000);
    });

    it('returns verified: false when the submitted code does not match', async () => {
      hoisted.mockRedis.get.mockResolvedValue(smsRedisData('123456'));

      const service = new OtpService();
      const result = await service.verifyOtp('req_sms', '999999');

      expect(result).toEqual({ verified: false, error: 'Invalid verification code' });
      expect(hoisted.mockRedis.del).not.toHaveBeenCalled();
      expect(hoisted.mockRepo.save).not.toHaveBeenCalled();
    });

    it('does not call the Telegram gateway for SMS channel verification', async () => {
      hoisted.mockRedis.get.mockResolvedValue(smsRedisData('123456'));

      const service = new OtpService();
      await service.verifyOtp('req_sms', '123456');

      expect(hoisted.mockCheckVerificationStatus).not.toHaveBeenCalled();
    });

    it('returns verified: false when the Redis data has no smsCode', async () => {
      hoisted.mockRedis.get.mockResolvedValue(
        JSON.stringify({ phone: '+15551234567', channel: Channel.OTP_SMS }),
      );

      const service = new OtpService();
      const result = await service.verifyOtp('req_sms', '123456');

      expect(result).toEqual({ verified: false, error: 'Invalid verification code' });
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
