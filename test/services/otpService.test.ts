import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  mockRepo: {
    create: vi.fn((x: unknown) => x),
    save: vi.fn(async (x: unknown) => x),
    findOne: vi.fn(),
    update: vi.fn(),
  },
  mockSendVerificationMessage: vi.fn(),
  mockCheckVerificationStatus: vi.fn(),
}));

vi.mock('../../src/database/config', () => ({
  AppDataSource: { getRepository: vi.fn(() => hoisted.mockRepo) },
}));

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

    it('persists a verification record and returns the gateway request id', async () => {
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: true,
        result: { request_id: 'req_123', phone_number: '+15551234567' },
      });

      const service = new OtpService();
      const result = await service.requestOtp('+15551234567', 'user-1');

      expect(result.requestId).toBe('req_123');
      expect(result.expiresAt.getTime()).toBeGreaterThan(Date.now());
      expect(hoisted.mockSendVerificationMessage).toHaveBeenCalledWith(
        expect.objectContaining({ phone_number: '+15551234567', code_length: 6, ttl: 300 }),
      );
      expect(hoisted.mockRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-1',
          channel: Channel.OTP_TELEGRAM,
          verified: false,
          otpToken: 'req_123',
        }),
      );
      expect(hoisted.mockRepo.save).toHaveBeenCalled();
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
    });
  });

  describe('verifyOtp', () => {
    it('returns an error when the request id is unknown', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(null);

      const service = new OtpService();
      const result = await service.verifyOtp('req_missing', '123456');

      expect(result).toEqual({ verified: false, error: 'OTP request not found' });
      expect(hoisted.mockCheckVerificationStatus).not.toHaveBeenCalled();
    });

    it('returns an error when the OTP was already used', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue({
        verified: true,
        otpTokenExp: new Date(Date.now() + 60_000),
      });

      const service = new OtpService();
      const result = await service.verifyOtp('req_used', '123456');

      expect(result).toEqual({ verified: false, error: 'OTP already used' });
    });

    it('returns an error when the OTP has expired', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue({
        verified: false,
        otpTokenExp: new Date(Date.now() - 1_000),
      });

      const service = new OtpService();
      const result = await service.verifyOtp('req_expired', '123456');

      expect(result).toEqual({ verified: false, error: 'OTP expired' });
    });

    it('throws an AuthError when the gateway check fails', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue({
        verified: false,
        otpTokenExp: new Date(Date.now() + 60_000),
      });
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
      hoisted.mockRepo.findOne.mockResolvedValue({
        verified: false,
        otpTokenExp: new Date(Date.now() + 60_000),
      });
      hoisted.mockCheckVerificationStatus.mockResolvedValue({
        success: true,
        result: { verification_status: { status: 'code_invalid', updated_at: 0 } },
      });

      const service = new OtpService();
      const result = await service.verifyOtp('req_1', '000000');

      expect(result).toEqual({ verified: false, error: 'Invalid verification code' });
    });

    it('marks the record verified when the gateway reports code_valid', async () => {
      const record = { verified: false, otpTokenExp: new Date(Date.now() + 60_000) };
      hoisted.mockRepo.findOne.mockResolvedValue(record);
      hoisted.mockCheckVerificationStatus.mockResolvedValue({
        success: true,
        result: { verification_status: { status: 'code_valid', updated_at: 0 } },
      });

      const service = new OtpService();
      const result = await service.verifyOtp('req_1', '123456');

      expect(result).toEqual({ verified: true });
      expect(record.verified).toBe(true);
      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(record);
    });
  });

  describe('linkToUser', () => {
    it('updates the otp record with the resolved user id', async () => {
      const service = new OtpService();
      await service.linkToUser('req_1', 'user-1');

      expect(hoisted.mockRepo.update).toHaveBeenCalledWith(
        { otpToken: 'req_1' },
        { userId: 'user-1' },
      );
    });
  });
});
