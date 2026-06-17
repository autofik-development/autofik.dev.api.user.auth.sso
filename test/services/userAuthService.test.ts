import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => {
  const repos = new Map<unknown, ReturnType<typeof createMockRepo>>();

  function createMockRepo() {
    return {
      create: vi.fn((x: unknown) => ({ ...(x as Record<string, unknown>) })),
      save: vi.fn(async (x: Record<string, unknown>) => ({
        id: x.id ?? `id-${Math.random().toString(36).slice(2)}`,
        ...x,
      })),
      findOne: vi.fn(async (): Promise<any> => null),
      update: vi.fn(async () => undefined),
    };
  }

  const getRepository = vi.fn((entity: unknown) => {
    if (!repos.has(entity)) {
      repos.set(entity, createMockRepo());
    }
    return repos.get(entity)!;
  });

  const mockProvisionUser = vi.fn(async () => ({ authentikSub: '' }));

  return {
    repos,
    getRepository,
    mockCheckSendAbility: vi.fn(),
    mockSendVerificationMessage: vi.fn(),
    mockCheckVerificationStatus: vi.fn(),
    mockProvisionUser,
  };
});

vi.mock('../../src/database/config', () => ({
  AppDataSource: { getRepository: hoisted.getRepository },
}));

vi.mock('../../src/config/redisConfig', () => ({
  getRedisClient: vi.fn(() => ({
    set: vi.fn(async () => 'OK'),
    get: vi.fn(async () =>
      JSON.stringify({ phone: '+15551234567', channel: 'otp_telegram' }),
    ),
    del: vi.fn(async () => 1),
  })),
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
    return { sendOtp: vi.fn() };
  }),
}));

vi.mock('../../src/services/authentikService', () => ({
  AuthentikService: vi.fn().mockImplementation(function () {
    return { provisionUser: hoisted.mockProvisionUser };
  }),
}));


import { LoginType, User, UserRole, UserStatus } from '../../src/entities/user';
import { AuthIdentity, AuthProvider } from '../../src/entities/userAuthIdentity';
import { Device } from '../../src/entities/userDevice';
import { OtpVerification } from '../../src/entities/userVerifyOtp';
import { VerifyToken } from '../../src/entities/userVerifyToken';
import { UserAuthService } from '../../src/services/userAuthService';

function repoFor(entity: unknown) {
  return hoisted.getRepository(entity);
}

describe('UserAuthService', () => {
  beforeEach(() => {
    hoisted.repos.clear();
    hoisted.mockCheckSendAbility.mockReset();
    hoisted.mockCheckSendAbility.mockResolvedValue({ success: true });
    hoisted.mockSendVerificationMessage.mockReset();
    hoisted.mockCheckVerificationStatus.mockReset();
    hoisted.mockProvisionUser.mockReset();
    hoisted.mockProvisionUser.mockResolvedValue({ authentikSub: '' });
  });

  describe('requestOtp', () => {
    it('rejects phone numbers that are not in E.164 format', async () => {
      const service = new UserAuthService();

      await expect(service.requestOtp('0812345678')).rejects.toMatchObject({
        code: 'INVALID_PHONE',
        statusCode: 400,
      });
      expect(hoisted.mockSendVerificationMessage).not.toHaveBeenCalled();
    });

    it('sends a verification code for a valid E.164 phone number', async () => {
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: true,
        result: { request_id: 'req_1', phone_number: '+15551234567' },
      });

      const service = new UserAuthService();
      const result = await service.requestOtp('+15551234567');

      expect(result.requestId).toBe('req_1');
    });
  });

  describe('verifyOtp', () => {
    it('rejects invalid phone numbers before checking the OTP', async () => {
      const service = new UserAuthService();

      await expect(
        service.verifyOtp({ phone: 'not-a-phone', code: '123456', requestId: 'req_1' }),
      ).rejects.toMatchObject({ code: 'INVALID_PHONE', statusCode: 400 });
      expect(hoisted.mockCheckVerificationStatus).not.toHaveBeenCalled();
    });

    it('rejects an invalid OTP without creating or updating a user', async () => {
      repoFor(OtpVerification).findOne.mockResolvedValue({
        verified: false,
        otpTokenExp: new Date(Date.now() + 60_000),
      });
      hoisted.mockCheckVerificationStatus.mockResolvedValue({
        success: true,
        result: { verification_status: { status: 'code_invalid', updated_at: 0 } },
      });

      const service = new UserAuthService();
      await expect(
        service.verifyOtp({ phone: '+15551234567', code: '000000', requestId: 'req_1' }),
      ).rejects.toMatchObject({ code: 'INVALID_OTP', statusCode: 400 });

      expect(repoFor(User).save).not.toHaveBeenCalled();
    });

    it('registers a new user, links the auth identity, and issues tokens on a valid OTP', async () => {
      repoFor(OtpVerification).findOne.mockResolvedValue({
        verified: false,
        otpTokenExp: new Date(Date.now() + 60_000),
      });
      hoisted.mockCheckVerificationStatus.mockResolvedValue({
        success: true,
        result: { verification_status: { status: 'code_valid', updated_at: 0 } },
      });
      repoFor(User).findOne.mockResolvedValue(null);
      repoFor(AuthIdentity).findOne.mockResolvedValue(null);
      repoFor(Device).findOne.mockResolvedValue(null);
      repoFor(VerifyToken).findOne.mockResolvedValue(null);
      hoisted.mockProvisionUser.mockResolvedValue({ authentikSub: 'new-ak-123' });

      const service = new UserAuthService();
      const result = await service.verifyOtp({
        phone: '+15551234567',
        code: '123456',
        requestId: 'req_1',
        clientDeviceId: 'device-abc',
        userAgent: 'vitest',
        ipAddress: '127.0.0.1',
      });

      expect(result.isNewUser).toBe(true);
      expect(result.user.phoneNumber).toBe('+15551234567');
      expect(result.authentikSub).toBe('new-ak-123');
      expect(result.accessToken).toEqual(expect.any(String));
      expect(result.refreshToken).toEqual(expect.any(String));
      expect(result.sessionId).toEqual(expect.any(String));
      expect(hoisted.mockProvisionUser).toHaveBeenCalledWith('+15551234567', expect.any(String));

      expect(repoFor(User).save).toHaveBeenCalledWith(
        expect.objectContaining({
          phoneNumber: '+15551234567',
          loginType: LoginType.TELEGRAM,
          role: UserRole.USER,
          userStatus: UserStatus.ACTIVE,
        }),
      );

      expect(repoFor(AuthIdentity).save).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: AuthProvider.TELEGRAM,
          providerUserId: '+15551234567',
        }),
      );

      expect(repoFor(Device).save).toHaveBeenCalledWith(
        expect.objectContaining({
          clientDeviceId: 'device-abc',
          userAgent: 'vitest',
          lastIp: '127.0.0.1',
        }),
      );

      expect(repoFor(OtpVerification).update).toHaveBeenCalledWith(
        { otpToken: expect.any(String) }, // generated UUID, not the gateway requestId
        { userId: expect.any(String) },
      );

      expect(repoFor(User).update).toHaveBeenCalledWith(expect.any(String), {
        lastLogin: expect.any(Date),
      });
    });

    it('logs in an existing user without creating a new account', async () => {
      repoFor(OtpVerification).findOne.mockResolvedValue({
        verified: false,
        otpTokenExp: new Date(Date.now() + 60_000),
      });
      hoisted.mockCheckVerificationStatus.mockResolvedValue({
        success: true,
        result: { verification_status: { status: 'code_valid', updated_at: 0 } },
      });

      repoFor(User).findOne.mockResolvedValue({
        id: 'user-existing',
        phoneNumber: '+15551234567',
        role: UserRole.USER,
        authentikUserId: 'authentik-1',
        profile: { username: 'john' },
      });
      repoFor(AuthIdentity).findOne.mockResolvedValue(null);
      repoFor(Device).findOne.mockResolvedValue(null);
      repoFor(VerifyToken).findOne.mockResolvedValue(null);

      const service = new UserAuthService();
      const result = await service.verifyOtp({
        phone: '+15551234567',
        code: '123456',
        requestId: 'req_1',
        clientDeviceId: 'device-abc',
      });

      expect(result.isNewUser).toBe(false);
      expect(result.authentikSub).toBe('authentik-1');
      expect(result.user.profile?.username).toBe('john');
      expect(repoFor(User).save).not.toHaveBeenCalled();
      expect(hoisted.mockProvisionUser).not.toHaveBeenCalled();
    });
  });
});
