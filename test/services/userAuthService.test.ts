import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => {
  // UserService
  const mockFindByPhone = vi.fn(async (): Promise<any> => null);
  const mockCreateWithPhone = vi.fn(async (phone: string) => ({
    id: 'new-user-id',
    phoneNumber: phone,
    loginType: 'telegram',
    role: 'user',
    userStatus: 'active',
  }));
  const mockUpdateLoginType = vi.fn(async () => undefined);
  const mockUpdateLastLogin = vi.fn(async () => undefined);
  const mockIsProfileAndVehicleVerified = vi.fn(async () => false);

  // UserOtpService
  const mockRequestOtp = vi.fn();
  const mockSendSmsOtp = vi.fn();
  const mockVerifyOtp = vi.fn();
  const mockLinkToUser = vi.fn(async () => undefined);
  const mockResendOtpViaTelegram = vi.fn();
  const mockResendOtpViaSms = vi.fn();

  // AuthentikServiceUtiles
  const mockProvisionUser = vi.fn(async () => ({
    authentikSub: 'ak-sub',
    appPasswordIdentifier: 'tg-ak-sub-device',
    appPasswordKey: 'app-pw-key',
  }));
  const mockGetOrCreateAppPassword = vi.fn(async () => ({
    identifier: 'tg-existing-device',
    key: 'app-pw-key',
  }));
  const mockMintToken = vi.fn(async () => ({ accessToken: 'jwt-from-authentik', expiresIn: 1800 }));
  const mockRefreshAccessToken = vi.fn();

  // SessionServiceUtiles
  const mockIssueTokens = vi.fn(async () => ({
    accessToken: 'jwt-from-authentik',
    accessTokenExpiresAt: new Date(Date.now() + 30 * 60 * 1000),
    sessionId: 'session-id',
  }));
  const mockFindSessionById = vi.fn(async (): Promise<any> => null);

  // UserDeviceService
  const mockFindOrCreateDevice = vi.fn(async () => ({ id: 'device-id', clientDeviceId: 'device-abc' }));

  // UserAuthRepository
  const mockCreateOrUpdate = vi.fn(async () => undefined);

  // Redis
  const mockRedisSetex = vi.fn(async () => 'OK');
  const mockRedisGet = vi.fn(async () => null);
  const mockRedisDel = vi.fn(async () => 1);

  // AuthentikClient
  const mockGetAuthorizationUrl = vi.fn(
    () =>
      'https://authentik.example.com/application/o/authorize/?response_type=code&client_id=test&redirect_uri=https%3A%2F%2Fapp.example.com%2Fcallback&scope=openid+profile+email+offline_access&code_challenge=test&code_challenge_method=S256&state=test-state',
  );

  return {
    mockFindByPhone,
    mockCreateWithPhone,
    mockUpdateLoginType,
    mockUpdateLastLogin,
    mockIsProfileAndVehicleVerified,
    mockRequestOtp,
    mockSendSmsOtp,
    mockVerifyOtp,
    mockLinkToUser,
    mockResendOtpViaTelegram,
    mockResendOtpViaSms,
    mockProvisionUser,
    mockGetOrCreateAppPassword,
    mockMintToken,
    mockRefreshAccessToken,
    mockIssueTokens,
    mockFindSessionById,
    mockFindOrCreateDevice,
    mockCreateOrUpdate,
    mockRedisSetex,
    mockRedisGet,
    mockRedisDel,
    mockGetAuthorizationUrl,
  };
});

vi.mock('../../src/services/userService', () => ({
  UserService: vi.fn().mockImplementation(function () {
    return {
      findByPhone: hoisted.mockFindByPhone,
      createWithPhone: hoisted.mockCreateWithPhone,
      updateLoginType: hoisted.mockUpdateLoginType,
      updateLastLogin: hoisted.mockUpdateLastLogin,
      isProfileAndVehicleVerified: hoisted.mockIsProfileAndVehicleVerified,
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

vi.mock('../../src/config', () => ({
  getRedisClient: vi.fn().mockImplementation(function () {
    return {
      setex: hoisted.mockRedisSetex,
      get: hoisted.mockRedisGet,
      del: hoisted.mockRedisDel,
    };
  }),
  AuthentikClient: vi.fn().mockImplementation(function () {
    return {
      getAuthorizationUrl: hoisted.mockGetAuthorizationUrl,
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

    process.env.AUTHENTIK_URL = 'https://authentik.example.com';
    process.env.AUTHENTIK_CLIENT_ID = 'client-id';
    process.env.AUTHENTIK_CLIENT_SECRET = 'client-secret';
    process.env.AUTHENTIK_REDIRECT_URI = 'https://app.example.com/callback';
    process.env.AUTHENTIK_API_TOKEN = 'api-token';
    process.env.AUTHENTIK_APP_SLUG = 'authentik-user';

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
    hoisted.mockRedisSetex.mockResolvedValue('OK');
    hoisted.mockRedisGet.mockResolvedValue(null);
    hoisted.mockRedisDel.mockResolvedValue(1);
    hoisted.mockGetAuthorizationUrl.mockReturnValue(
      'https://authentik.example.com/application/o/authorize/?response_type=code&client_id=test&redirect_uri=https%3A%2F%2Fapp.example.com%2Fcallback&scope=openid+profile+email+offline_access&code_challenge=test&code_challenge_method=S256&state=test-state',
    );
    hoisted.mockIsProfileAndVehicleVerified.mockResolvedValue(false);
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
      expect(hoisted.mockRequestOtp).toHaveBeenCalledWith('+15551234567', undefined);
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
      expect(hoisted.mockSendSmsOtp).toHaveBeenCalledWith('+15551234567', undefined);
    });
  });

  describe('verifyOtp', () => {
    it('rejects invalid phone numbers before checking the OTP', async () => {
      const service = new UserAuthService();
      await expect(
        service.verifyOtp({ phone: 'not-a-phone', code: '123456', requestId: 'req_1' }),
      ).rejects.toMatchObject({ code: 'INVALID_PHONE', statusCode: 400 });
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
      expect(result.loginUrl).toBeDefined();
      expect(result.loginToken).toBeDefined();
      expect(typeof result.loginUrl).toBe('string');
      expect(typeof result.loginToken).toBe('string');
      expect(result.loginUrl).toContain('login_token=' + result.loginToken);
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
      hoisted.mockIsProfileAndVehicleVerified.mockResolvedValue(true);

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
      expect(result.loginUrl).toBeDefined();
      expect(result.loginToken).toBeDefined();
      expect(hoisted.mockCreateWithPhone).not.toHaveBeenCalled();
      expect(hoisted.mockProvisionUser).not.toHaveBeenCalled();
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

      const service = new UserAuthService();
      const result = await service.verifyOtp({
        phone: '+15551234567',
        code: '123456',
        requestId: 'req_1',
      });

      expect(result.state).toBe('resume_onboarding');
      expect(result.isNewUser).toBe(false);
      expect(result.loginUrl).toBeDefined();
      expect(result.loginToken).toBeDefined();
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

      expect(hoisted.mockVerifyOtp).toHaveBeenCalledWith('sms-req-1', '123456', { fromPhone: false });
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
      expect(hoisted.mockResendOtpViaTelegram).toHaveBeenCalledWith('+15551234567', undefined);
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
      expect(hoisted.mockResendOtpViaSms).toHaveBeenCalledWith('+15551234567', undefined);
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

      expect(hoisted.mockRefreshAccessToken).toHaveBeenCalledWith('tg-pk-device');
      expect(result.state).toBe('refresh');
      expect(result.accessToken).toBe('refreshed-jwt');
      expect(result.accessTokenExpiresAt).toBeInstanceOf(Date);
    });
  });
});
