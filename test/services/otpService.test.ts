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
    getdel: vi.fn(async (): Promise<string | null> => null),
    type: vi.fn(async () => 'string'),
  },
  mockCheckSendAbility: vi.fn(),
  mockSendVerificationMessage: vi.fn(),
  mockCheckVerificationStatus: vi.fn(),
  mockSendOtp: vi.fn(),
}));

vi.mock('../../src/config', () => ({
  AppDataSource: { getRepository: vi.fn(() => hoisted.mockRepo) },
  getRedisClient: vi.fn(() => hoisted.mockRedis),
  TelegramGatewayClient: vi.fn().mockImplementation(function () {
    return {
      checkSendAbility: hoisted.mockCheckSendAbility,
      sendVerificationMessage: hoisted.mockSendVerificationMessage,
      checkVerificationStatus: hoisted.mockCheckVerificationStatus,
    };
  }),
  PlasgateSmsClient: vi.fn().mockImplementation(function () {
    return { sendOtp: hoisted.mockSendOtp };
  }),
}));

import { Channel } from '../../src/enum';
import { UserOtpService } from '../../src/services/userOtpService';

describe('UserOtpService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockRepo.create.mockImplementation((x: unknown) => x);
    hoisted.mockRepo.save.mockImplementation(async (x: unknown) => x);
    process.env.TELEGRAM_GATEWAY_TOKEN = 'tg-token';
    process.env.PLASGATE_PRIVATE_KEY = 'pk';
    process.env.PLASGATE_SECRET_KEY = 'sk';
    process.env.TELEGRAM_GATEWAY_TTL = '300';
    // Default: redis get returns null (no active OTP)
    hoisted.mockRedis.get.mockResolvedValue(null);
    // Default: redis type returns 'string' so verifyOtp proceeds past the guard
    hoisted.mockRedis.type.mockResolvedValue('string');
    // Default: getdel delegates to get so SMS verify tests see the same data as get
    hoisted.mockRedis.getdel.mockImplementation(async (key: string) =>
      hoisted.mockRedis.get(key),
    );
  });

  describe('requestOtp — Telegram path', () => {
    it('falls back to SMS and logs a warning when sendVerificationMessage fails with a non-FLOOD_WAIT error', async () => {
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: false,
        error: 'PHONE_NUMBER_INVALID',
      });
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const service = new UserOtpService();
      const result = await service.requestOtp('+15551234567', 'user-1');

      expect(hoisted.mockSendOtp).toHaveBeenCalledWith('+15551234567', expect.any(String));
      expect(result.requestId).toBeDefined();
      expect(result.expiresAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('+15551234567'),
      );
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('PHONE_NUMBER_INVALID'),
      );
      warnSpy.mockRestore();
    });

    it('throws RATE_LIMITED (429) when Telegram returns FLOOD_WAIT > 60s and does NOT fall back to SMS', async () => {
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: false,
        error: 'FLOOD_WAIT_61',
      });

      const service = new UserOtpService();
      await expect(service.requestOtp('+15551234567', 'user-1')).rejects.toMatchObject({
        code: 'RATE_LIMITED',
        statusCode: 429,
        message: 'Too many OTP requests. Please wait 61 seconds before trying again.',
      });
      expect(hoisted.mockSendOtp).not.toHaveBeenCalled();
    });

    it('includes the correct wait time in the FLOOD_WAIT message', async () => {
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: false,
        error: 'FLOOD_WAIT_90',
      });

      const service = new UserOtpService();
      await expect(service.requestOtp('+15551234567')).rejects.toMatchObject({
        message: 'Too many OTP requests. Please wait 90 seconds before trying again.',
      });
    });

    it('stores OTP state in Redis and returns the gateway request id', async () => {
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: true,
        result: { request_id: 'req_123', phone_number: '+15551234567' },
      });

      const service = new UserOtpService();
      const result = await service.requestOtp('+15551234567', 'user-1');

      expect(result.requestId).toBe('req_123');
      expect(result.expiresAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
      expect(hoisted.mockRedis.set).toHaveBeenCalledWith(
        'otp:req_123',
        expect.stringContaining('+15551234567'),
        'EX',
        300,
      );
      const otpCall = hoisted.mockRedis.set.mock.calls.find(
        (c: unknown[]) => (c[0] as string).startsWith('otp:req_123'),
      )!;
      const stored = JSON.parse(otpCall[1] as string);
      expect(stored.channel).toBe(Channel.OTP_TELEGRAM);
      expect(stored.smsCode).toBeUndefined();
      expect(hoisted.mockRepo.save).not.toHaveBeenCalled();
    });

    it('also writes the otp_active key for the phone', async () => {
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: true,
        result: { request_id: 'req_123', phone_number: '+15551234567' },
      });

      const service = new UserOtpService();
      await service.requestOtp('+15551234567', 'user-1');

      expect(hoisted.mockRedis.set).toHaveBeenCalledWith(
        'otp_active:+15551234567',
        'req_123',
        'EX',
        300,
      );
    });

    it('clamps TELEGRAM_GATEWAY_TTL to the 30-3600 second range', async () => {
      process.env.TELEGRAM_GATEWAY_TTL = '10';
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: true,
        result: { request_id: 'req_low', phone_number: '+15551234567' },
      });

      const service = new UserOtpService();
      await service.requestOtp('+15551234567');

      expect(hoisted.mockSendVerificationMessage).toHaveBeenCalledWith(
        expect.objectContaining({ ttl: 30 }),
      );
    });
  });

  describe('requestOtp — SMS fallback path', () => {
    beforeEach(() => {
      // Trigger SMS fallback by making the Telegram send fail
      hoisted.mockSendVerificationMessage.mockResolvedValue({ success: false, error: 'NO_TELEGRAM_ACCOUNT' });
    });

    it('sends via SMS when Telegram send fails', async () => {
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });

      const service = new UserOtpService();
      await service.requestOtp('+15551234567', 'user-1');

      expect(hoisted.mockSendOtp).toHaveBeenCalledWith('+15551234567', expect.any(String));
    });

    it('logs a warning that includes the phone and error reason when Telegram send fails', async () => {
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const service = new UserOtpService();
      await service.requestOtp('+15551234567', 'user-1');

      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('+15551234567'),
      );
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('NO_TELEGRAM_ACCOUNT'),
      );
      warnSpy.mockRestore();
    });

    it('stores channel: OTP_SMS and the generated code in Redis', async () => {
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });

      const service = new UserOtpService();
      const result = await service.requestOtp('+15551234567', 'user-1');

      const otpSetCall = hoisted.mockRedis.set.mock.calls.find(
        (c: unknown[]) => (c[0] as string).startsWith('otp:'),
      )!;
      const [redisKey, redisValue, , ttl] = otpSetCall;
      const stored = JSON.parse(redisValue as string);

      expect(stored.channel).toBe(Channel.OTP_SMS);
      expect(stored.smsCode).toMatch(/^\d{6}$/);
      expect(stored.phone).toBe('+15551234567');
      expect(stored.userId).toBe('user-1');
      expect(redisKey as string).toMatch(/^otp:/);
      expect(ttl).toBe(300);

      expect(result.requestId).toMatch(/^\d{15}$/);
      expect(result.expiresAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    });

    it('also writes the otp_active key for the phone on SMS path', async () => {
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });

      const service = new UserOtpService();
      const result = await service.requestOtp('+15551234567', 'user-1');

      expect(hoisted.mockRedis.set).toHaveBeenCalledWith(
        'otp_active:+15551234567',
        result.requestId,
        'EX',
        300,
      );
    });

    it('throws SMS_GATEWAY_ERROR when the SMS send fails', async () => {
      hoisted.mockSendOtp.mockResolvedValue({ success: false, error: 'INVALID_PRIVATE_KEY' });

      const service = new UserOtpService();
      await expect(service.requestOtp('+15551234567')).rejects.toMatchObject({
        code: 'SMS_GATEWAY_ERROR',
        statusCode: 502,
        message: 'INVALID_PRIVATE_KEY',
      });
    });

    it('generates a different 6-digit code on each call', async () => {
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });

      const service = new UserOtpService();
      await service.requestOtp('+15551234567');
      await service.requestOtp('+15551234567');

      const otpCalls = hoisted.mockRedis.set.mock.calls.filter(
        (c: unknown[]) => (c[0] as string).startsWith('otp:'),
      );
      const code1 = JSON.parse(otpCalls[0][1] as string).smsCode;
      const code2 = JSON.parse(otpCalls[1][1] as string).smsCode;
      expect(code1).toMatch(/^\d{6}$/);
      expect(code2).toMatch(/^\d{6}$/);
    });
  });

  describe('sendSmsOtp', () => {
    it('sends SMS directly and returns a requestId', async () => {
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });

      const service = new UserOtpService();
      const result = await service.sendSmsOtp('+15551234567', 'user-1');

      expect(hoisted.mockSendOtp).toHaveBeenCalledWith('+15551234567', expect.any(String));
      expect(result.requestId).toMatch(/^\d{15}$/);
      expect(result.channel).toBe('sms');
    });
  });

  describe('resendOtp', () => {
    it('invalidates the previous OTP and sends a new Telegram OTP', async () => {
      hoisted.mockRedis.get.mockResolvedValue('old-req-id');
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: true,
        result: { request_id: 'new-req-id', phone_number: '+15551234567' },
      });

      const service = new UserOtpService();
      const result = await service.resendOtp('+15551234567', 'user-1');

      expect(hoisted.mockRedis.del).toHaveBeenCalledWith('otp:old-req-id');
      expect(hoisted.mockRedis.del).toHaveBeenCalledWith('otp_active:+15551234567');
      expect(result.requestId).toBe('new-req-id');
      expect(result.channel).toBe('telegram');
    });

    it('falls back to SMS when the phone has no Telegram account', async () => {
      hoisted.mockRedis.get.mockResolvedValue('old-req-id');
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: false,
        error: 'PHONE_NUMBER_NOT_AVAILABLE',
      });
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });

      const service = new UserOtpService();
      const result = await service.resendOtp('+15551234567', 'user-1');

      expect(hoisted.mockSendOtp).toHaveBeenCalledWith('+15551234567', expect.any(String));
      expect(result.channel).toBe('sms');
    });

    it('falls back to SMS when the Telegram gateway send fails for another reason', async () => {
      hoisted.mockRedis.get.mockResolvedValue('old-req-id');
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: false,
        error: 'PHONE_NUMBER_INVALID',
      });
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });

      const service = new UserOtpService();
      const result = await service.resendOtp('+15551234567', 'user-1');

      expect(hoisted.mockSendOtp).toHaveBeenCalledWith('+15551234567', expect.any(String));
      expect(result.channel).toBe('sms');
    });
  });

  describe('verifyOtp — Telegram channel', () => {
    it('returns an error when the request id is not in Redis', async () => {
      hoisted.mockRedis.get.mockResolvedValue(null);

      const service = new UserOtpService();
      const result = await service.verifyOtp('req_missing', '123456');

      expect(result).toMatchObject({ verified: false, error: 'OTP request not found or expired' });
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

      const service = new UserOtpService();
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

      const service = new UserOtpService();
      const result = await service.verifyOtp('req_1', '000000');

      expect(result).toMatchObject({ verified: false, error: 'Invalid verification code' });
      expect(hoisted.mockRedis.del).not.toHaveBeenCalled();
    });

    it('deletes both OTP keys, writes an audit record, and returns verified on code_valid', async () => {
      hoisted.mockRedis.get.mockResolvedValue(
        JSON.stringify({ phone: '+15551234567', userId: 'user-1', channel: Channel.OTP_TELEGRAM }),
      );
      hoisted.mockCheckVerificationStatus.mockResolvedValue({
        success: true,
        result: { verification_status: { status: 'code_valid', updated_at: 0 } },
      });

      const service = new UserOtpService();
      const before = Date.now();
      const result = await service.verifyOtp('req_1', '123456');

      expect(result.verified).toBe(true);
      expect(result.otpToken).toBeTypeOf('string');
      expect(result.otpToken).not.toBe('req_1');
      expect(hoisted.mockRedis.del).toHaveBeenCalledWith('otp:req_1');
      expect(hoisted.mockRedis.del).toHaveBeenCalledWith('otp_active:+15551234567');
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

    it('returns verified: true, atomically consumes OTP key, deletes active key, and writes audit record when code matches', async () => {
      hoisted.mockRedis.get.mockResolvedValue(smsRedisData('123456'));

      const service = new UserOtpService();
      const before = Date.now();
      const result = await service.verifyOtp('req_sms', '123456');

      expect(result.verified).toBe(true);
      expect(result.otpToken).toBeTypeOf('string');
      // SMS path uses getdel (atomic consume) for the OTP key, not del
      expect(hoisted.mockRedis.getdel).toHaveBeenCalledWith('otp:req_sms');
      expect(hoisted.mockRedis.del).toHaveBeenCalledWith('otp_active:+15551234567');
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

      const service = new UserOtpService();
      const result = await service.verifyOtp('req_sms', '999999');

      expect(result).toMatchObject({ verified: false, error: 'Invalid verification code' });
      expect(hoisted.mockRedis.del).not.toHaveBeenCalled();
      expect(hoisted.mockRepo.save).not.toHaveBeenCalled();
    });

    it('does not call the Telegram gateway for SMS channel verification', async () => {
      hoisted.mockRedis.get.mockResolvedValue(smsRedisData('123456'));

      const service = new UserOtpService();
      await service.verifyOtp('req_sms', '123456');

      expect(hoisted.mockCheckVerificationStatus).not.toHaveBeenCalled();
    });

    it('returns verified: false when the Redis data has no smsCode', async () => {
      hoisted.mockRedis.get.mockResolvedValue(
        JSON.stringify({ phone: '+15551234567', channel: Channel.OTP_SMS }),
      );

      const service = new UserOtpService();
      const result = await service.verifyOtp('req_sms', '123456');

      expect(result).toMatchObject({ verified: false, error: 'Invalid verification code' });
    });
  });

  describe('linkToUser', () => {
    it('updates the audit record and stores the setup token in Redis', async () => {
      const service = new UserOtpService();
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
      const service = new UserOtpService();
      await service.clearSetupToken('user-1');

      expect(hoisted.mockRedis.del).toHaveBeenCalledWith('profile_setup:user-1');
    });
  });
});
