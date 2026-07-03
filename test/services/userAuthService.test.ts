import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  // UserService
  mockFindByPhone: vi.fn(async (): Promise<any> => null),
  mockCreateWithPhone: vi.fn(async (phone: string) => ({
    id: 'new-user-id',
    phoneNumber: phone,
    loginType: 'telegram',
    role: 'user',
    userStatus: 'active',
  })),
  mockUpdateLoginType: vi.fn(async () => undefined),
  mockUpdateLastLogin: vi.fn(async () => undefined),

  // UserOtpService
  mockRequestOtp: vi.fn(),
  mockSendSmsOtp: vi.fn(),
  mockVerifyOtp: vi.fn(),
  mockLinkToUser: vi.fn(async () => undefined),
  mockResendOtpViaTelegram: vi.fn(),
  mockResendOtpViaSms: vi.fn(),

  // AuthentikServiceUtiles
  mockProvisionUser: vi.fn(async () => ({
    authentikSub: 'ak-sub',
    appPasswordIdentifier: 'tg-ak-sub-device',
    appPasswordKey: 'app-pw-key',
  })),
  mockGetOrCreateAppPassword: vi.fn(async () => ({
    identifier: 'tg-existing-device',
    key: 'app-pw-key',
  })),
  mockMintToken: vi.fn(async () => ({ accessToken: 'jwt-from-authentik', expiresIn: 1800 })),
  mockRefreshAccessToken: vi.fn(),

  // SessionServiceUtiles
  mockIssueTokens: vi.fn(async () => ({
    accessToken: 'jwt-from-authentik',
    accessTokenExpiresAt: new Date(Date.now() + 30 * 60 * 1000),
    sessionId: 'session-id',
  })),
  mockFindSessionById: vi.fn(async (): Promise<any> => null),

  // UserDeviceService
  mockFindOrCreateDevice: vi.fn(async () => ({ id: 'device-id', clientDeviceId: 'device-abc' })),

  // UserAuthRepository
  mockCreateOrUpdate: vi.fn(async () => undefined),
}));

vi.mock('../../src/services/userService', () => ({
  UserService: vi.fn().mockImplementation(function () {
    return {
      findByPhone: hoisted.mockFindByPhone,
      createWithPhone: hoisted.mockCreateWithPhone,
      updateLoginType: hoisted.mockUpdateLoginType,
      updateLastLogin: hoisted.mockUpdateLastLogin,
    };
  }),
}));

vi.mock('../../src/services/userOtpService', () => ({
  UserOtpService: vi.fn().mockImplementation(function () {
    return {
      requestOtp: hoisted.mockRequestOtp,
      sendSmsOtp: hoisted.mockSendSmsOtp,
      verifyOtp: hoisted.mockVerifyOtp,
      linkToUser: hoisted.mockLinkToUser,
      resendOtpViaTelegram: hoisted.mockResendOtpViaTelegram,
      resendOtpViaSms: hoisted.mockResendOtpViaSms,
    };
  }),
}));

// UserAuthService imports AuthentikServiceUtiles and SessionServiceUtiles from '../utils' (barrel)
vi.mock('../../src/utils', () => ({
  AuthentikServiceUtiles: vi.fn().mockImplementation(function () {
    return {
      provisionUser: hoisted.mockProvisionUser,
      getOrCreateAppPassword: hoisted.mockGetOrCreateAppPassword,
      mintToken: hoisted.mockMintToken,
      refreshAccessToken: hoisted.mockRefreshAccessToken,
      deleteAppPassword: vi.fn(),
      setProfileVerified: vi.fn(),
      assignRoleGroup: vi.fn(),
    };
  }),
  SessionServiceUtiles: vi.fn().mockImplementation(function () {
    return {
      issueTokens: hoisted.mockIssueTokens,
      findById: hoisted.mockFindSessionById,
      setProfileVerified: vi.fn(),
      revoke: vi.fn(),
    };
  }),
  AuthError: class AuthError extends Error {
    constructor(public code: string, public statusCode: number, message: string) {
      super(message);
    }
  },
}));

vi.mock('../../src/services/userDeviceService', () => ({
  UserDeviceService: vi.fn().mockImplementation(function () {
    return { findOrCreate: hoisted.mockFindOrCreateDevice };
  }),
}));

vi.mock('../../src/repositories', () => ({
  UserAuthRepository: vi.fn().mockImplementation(function () {
    return { createOrUpdate: hoisted.mockCreateOrUpdate };
  }),
}));

import { UserAuthService } from '../../src/services/userAuthService';

describe('UserAuthService', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    hoisted.mockFindByPhone.mockResolvedValue(null);
    hoisted.mockCreateWithPhone.mockResolvedValue({
      id: 'new-user-id',
      phoneNumber: '+15551234567',
      loginType: 'telegram',
      role: 'user',
      userStatus: 'active',
    });
    hoisted.mockVerifyOtp.mockResolvedValue({
      verified: true,
      otpToken: 'otp-token-uuid',
      channel: 'otp_telegram',
    });
    hoisted.mockProvisionUser.mockResolvedValue({
      authentikSub: 'ak-sub',
      appPasswordIdentifier: 'tg-ak-sub-device',
      appPasswordKey: 'app-pw-key',
    });
    hoisted.mockMintToken.mockResolvedValue({ accessToken: 'jwt-from-authentik', expiresIn: 1800 });
    hoisted.mockIssueTokens.mockResolvedValue({
      accessToken: 'jwt-from-authentik',
      accessTokenExpiresAt: new Date(Date.now() + 30 * 60 * 1000),
      sessionId: 'session-id',
    });
    hoisted.mockFindOrCreateDevice.mockResolvedValue({ id: 'device-id' });
  });

  describe('requestOtp', () => {
    it('rejects phone numbers not in E.164 format', async () => {
      const service = new UserAuthService();
      await expect(service.requestOtp('0812345678')).rejects.toMatchObject({
        code: 'INVALID_PHONE',
        statusCode: 400,
      });
      expect(hoisted.mockRequestOtp).not.toHaveBeenCalled();
    });

    it('sends a verification code for a valid E.164 phone number', async () => {
      hoisted.mockRequestOtp.mockResolvedValue({
        requestId: 'req_1',
        expiresAt: new Date(),
        channel: 'telegram',
      });

      const service = new UserAuthService();
      const result = await service.requestOtp('+15551234567');

      expect(result.requestId).toBe('req_1');
      expect(hoisted.mockRequestOtp).toHaveBeenCalledWith('+15551234567', undefined, undefined);
    });
  });

  describe('requestSmsOtp', () => {
    it('rejects invalid phone numbers', async () => {
      const service = new UserAuthService();
      await expect(service.requestSmsOtp('badphone')).rejects.toMatchObject({
        code: 'INVALID_PHONE',
        statusCode: 400,
      });
    });

    it('calls sendSmsOtp for a valid phone', async () => {
      hoisted.mockSendSmsOtp.mockResolvedValue({
        requestId: 'sms-req-1',
        expiresAt: new Date(),
        channel: 'sms',
      });

      const service = new UserAuthService();
      const result = await service.requestSmsOtp('+15551234567');

      expect(result.requestId).toBe('sms-req-1');
      expect(hoisted.mockSendSmsOtp).toHaveBeenCalledWith('+15551234567', undefined, undefined);
    });
  });

  describe('verifyOtp', () => {
    it('rejects invalid phone numbers before checking the OTP', async () => {
      const service = new UserAuthService();
      await expect(
        service.verifyOtp({ phone: 'not-a-phone', code: '123456', requestId: 'req_1' }),
      ).rejects.toMatchObject({ code: 'INVALID_PHONE', statusCode: 400 });
      expect(hoisted.mockVerifyOtp).not.toHaveBeenCalled();
    });

    it('rejects an invalid OTP without creating a user', async () => {
      hoisted.mockVerifyOtp.mockResolvedValue({ verified: false, error: 'Invalid verification code' });

      const service = new UserAuthService();
      await expect(
        service.verifyOtp({ phone: '+15551234567', code: '000000', requestId: 'req_1' }),
      ).rejects.toMatchObject({ code: 'INVALID_OTP', statusCode: 400 });

      expect(hoisted.mockCreateWithPhone).not.toHaveBeenCalled();
    });

    it('throws ACCOUNT_DISABLED for suspended users', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'user-1',
        phoneNumber: '+15551234567',
        userStatus: 'suspended',
      });

      const service = new UserAuthService();
      await expect(
        service.verifyOtp({ phone: '+15551234567', code: '123456', requestId: 'req_1' }),
      ).rejects.toMatchObject({ code: 'ACCOUNT_DISABLED', statusCode: 403 });
    });

    it('registers a new user and returns state=register with isNewUser=true', async () => {
      const service = new UserAuthService();
      const result = await service.verifyOtp({
        phone: '+15551234567',
        code: '123456',
        requestId: 'req_1',
        clientDeviceId: 'device-abc',
      });

      expect(result.isNewUser).toBe(true);
      expect(result.state).toBe('register');
      expect(result.user.phoneNumber).toBe('+15551234567');
      expect(result.authentikSub).toBe('ak-sub');
      expect(result.accessToken).toBe('jwt-from-authentik');
      expect(result.sessionId).toBe('session-id');
      expect(hoisted.mockCreateWithPhone).toHaveBeenCalledWith('+15551234567', 'telegram');
      expect(hoisted.mockProvisionUser).toHaveBeenCalledWith(
        '+15551234567',
        'new-user-id',
        'device-id',
      );
    });

    it('logs in an existing user with a complete profile and returns state=login', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'user-existing',
        phoneNumber: '+15551234567',
        loginType: 'telegram',
        role: 'user',
        userStatus: 'active',
        authentikUserId: 'authentik-1',
        profile: { username: 'john' },
      });
      hoisted.mockGetOrCreateAppPassword.mockResolvedValue({
        identifier: 'tg-authentik-1-device',
        key: 'key123',
      });

      const service = new UserAuthService();
      const result = await service.verifyOtp({
        phone: '+15551234567',
        code: '123456',
        requestId: 'req_1',
        clientDeviceId: 'device-abc',
      });

      expect(result.isNewUser).toBe(false);
      expect(result.state).toBe('login');
      expect(result.authentikSub).toBe('authentik-1');
      expect(result.user.profile?.username).toBe('john');
      expect(hoisted.mockCreateWithPhone).not.toHaveBeenCalled();
      expect(hoisted.mockProvisionUser).not.toHaveBeenCalled();
      expect(hoisted.mockGetOrCreateAppPassword).toHaveBeenCalledWith('authentik-1', 'device-id');
    });

    it('returns state=resume_onboarding for an existing user without a username', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'user-existing',
        phoneNumber: '+15551234567',
        loginType: 'telegram',
        role: 'user',
        userStatus: 'active',
        authentikUserId: 'authentik-1',
        profile: null,
      });
      hoisted.mockGetOrCreateAppPassword.mockResolvedValue({
        identifier: 'tg-authentik-1-device',
        key: 'key123',
      });

      const service = new UserAuthService();
      const result = await service.verifyOtp({
        phone: '+15551234567',
        code: '123456',
        requestId: 'req_1',
      });

      expect(result.state).toBe('resume_onboarding');
      expect(result.isNewUser).toBe(false);
    });
  });

  describe('verifySmsOtp', () => {
    it('rejects invalid phone numbers', async () => {
      const service = new UserAuthService();
      await expect(
        service.verifySmsOtp({ phone: 'bad', code: '123456', requestId: 'req_1' }),
      ).rejects.toMatchObject({ code: 'INVALID_PHONE', statusCode: 400 });
    });

    it('verifies via the same verifyOtp path using the SMS requestId', async () => {
      const service = new UserAuthService();
      const result = await service.verifySmsOtp({
        phone: '+15551234567',
        code: '123456',
        requestId: 'sms-req-1',
      });

      expect(hoisted.mockVerifyOtp).toHaveBeenCalledWith('sms-req-1', '123456');
      expect(result.isNewUser).toBe(true);
      expect(result.state).toBe('register');
    });
  });

  describe('resendOtpViaTelegram', () => {
    it('rejects invalid phone numbers', async () => {
      const service = new UserAuthService();
      await expect(service.resendOtpViaTelegram('badphone')).rejects.toMatchObject({
        code: 'INVALID_PHONE',
        statusCode: 400,
      });
    });

    it('calls otpService.resendOtpViaTelegram for a valid phone', async () => {
      hoisted.mockResendOtpViaTelegram.mockResolvedValue({
        requestId: 'new-req',
        expiresAt: new Date(),
        channel: 'telegram',
      });

      const service = new UserAuthService();
      const result = await service.resendOtpViaTelegram('+15551234567');

      expect(result.requestId).toBe('new-req');
      expect(hoisted.mockResendOtpViaTelegram).toHaveBeenCalledWith('+15551234567', undefined, undefined);
    });
  });

  describe('resendOtpViaSms', () => {
    it('rejects invalid phone numbers', async () => {
      const service = new UserAuthService();
      await expect(service.resendOtpViaSms('badphone')).rejects.toMatchObject({
        code: 'INVALID_PHONE',
        statusCode: 400,
      });
    });

    it('calls otpService.resendOtpViaSms for a valid phone', async () => {
      hoisted.mockResendOtpViaSms.mockResolvedValue({
        requestId: 'new-sms-req',
        expiresAt: new Date(),
        channel: 'sms',
      });

      const service = new UserAuthService();
      const result = await service.resendOtpViaSms('+15551234567');

      expect(result.requestId).toBe('new-sms-req');
      expect(hoisted.mockResendOtpViaSms).toHaveBeenCalledWith('+15551234567', undefined, undefined);
    });
  });

  describe('refreshSession', () => {
    it('throws INVALID_SESSION when session is not found', async () => {
      hoisted.mockFindSessionById.mockResolvedValue(null);

      const service = new UserAuthService();
      await expect(service.refreshSession('bad-session-id')).rejects.toMatchObject({
        code: 'INVALID_SESSION',
        statusCode: 401,
      });
    });

    it('throws INVALID_SESSION when session has no phone', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'tg-pk-device',
        user: { id: 'user-1', phoneNumber: null },
      });

      const service = new UserAuthService();
      await expect(service.refreshSession('session-1')).rejects.toMatchObject({
        code: 'INVALID_SESSION',
        statusCode: 401,
      });
    });

    it('mints a new token using the stored app-password identifier', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'tg-pk-device',
        user: { id: 'user-1', phoneNumber: '+15551234567' },
      });
      hoisted.mockRefreshAccessToken.mockResolvedValue({
        accessToken: 'refreshed-jwt',
        expiresIn: 1800,
      });

      const service = new UserAuthService();
      const result = await service.refreshSession('session-1');

      expect(hoisted.mockRefreshAccessToken).toHaveBeenCalledWith('tg-pk-device', '+15551234567');
      expect(result.state).toBe('refresh');
      expect(result.accessToken).toBe('refreshed-jwt');
      expect(result.accessTokenExpiresAt).toBeInstanceOf(Date);
    });
  });
});
