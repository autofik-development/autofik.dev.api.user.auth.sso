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
  mockIsProfileAndVehicleVerified: vi.fn(async () => true),
  mockFindByAuthentikSub: vi.fn(async (): Promise<any> => null),

  // UserOtpService
  mockRequestOtp: vi.fn(),
  mockSendSmsOtp: vi.fn(),
  mockVerifyOtp: vi.fn(),
  mockLinkToUser: vi.fn(async () => undefined),
  mockResendOtpViaTelegram: vi.fn(),
  mockResendOtpViaSms: vi.fn(),

  // AuthentikServiceUtiles
  mockProvisionUser: vi.fn(async () => ({ authentikSub: 'ak-sub' })),
  mockGetTokensForUser: vi.fn(async () => ({
    accessToken: 'jwt-from-authentik',
    refreshToken: 'oauth-refresh-token',
    expiresIn: 900,
    sessionUuid: 'ak-session-uuid',
  })),
  mockRefreshOAuthToken: vi.fn(),
  mockRevokeAccessToken: vi.fn(async () => undefined),
  mockRevokeRefreshToken: vi.fn(async () => undefined),
  mockTerminateUserSessions: vi.fn(async () => undefined),
  mockPurgeUserOauthTokens: vi.fn(async () => undefined),
  mockEndSession: vi.fn(async () => undefined),

  // SessionServiceUtiles
  mockIssueTokens: vi.fn(async () => ({
    accessToken: 'jwt-from-authentik',
    accessTokenExpiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19),
    sessionId: 'session-id',
    sessionExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19),
  })),
  mockFindSessionById: vi.fn(async (): Promise<any> => null),
  mockFindByAuthentikSid: vi.fn(async (): Promise<any> => null),
  mockUpdateRefreshToken: vi.fn(async () => undefined),
  mockSyncAuthentikSid: vi.fn(async () => undefined),
  mockSessionRevoke: vi.fn(async () => undefined),
  mockRevokeAllForUser: vi.fn(async () => undefined),
  mockExtendExpiry: vi.fn(async () => new Date('2026-08-17T06:00:00.000Z')),
  mockBindAccessTokenToSession: vi.fn(async () => undefined),
  mockMarkAccessTokenRevoked: vi.fn(async () => undefined),
  mockSuppressBackchannelLogout: vi.fn(async () => undefined),
  mockIsBackchannelLogoutSuppressed: vi.fn(async () => false),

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
      isProfileAndVehicleVerified: hoisted.mockIsProfileAndVehicleVerified,
      findByAuthentikSub: hoisted.mockFindByAuthentikSub,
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

vi.mock('../../src/utils', () => ({
  AuthentikServiceUtiles: vi.fn().mockImplementation(function () {
    return {
      provisionUser: hoisted.mockProvisionUser,
      getTokensForUser: hoisted.mockGetTokensForUser,
      refreshOAuthToken: hoisted.mockRefreshOAuthToken,
      setProfileVerified: vi.fn(),
      assignRoleGroup: vi.fn(),
      revokeAccessToken: hoisted.mockRevokeAccessToken,
      revokeRefreshToken: hoisted.mockRevokeRefreshToken,
      terminateUserSessions: hoisted.mockTerminateUserSessions,
      purgeUserOauthTokens: hoisted.mockPurgeUserOauthTokens,
      endSession: hoisted.mockEndSession,
    };
  }),
  SessionServiceUtiles: vi.fn().mockImplementation(function () {
    return {
      issueTokens: hoisted.mockIssueTokens,
      findById: hoisted.mockFindSessionById,
      findByAuthentikSid: hoisted.mockFindByAuthentikSid,
      findByUserAndDevice: vi.fn(),
      updateRefreshToken: hoisted.mockUpdateRefreshToken,
      syncAuthentikSid: hoisted.mockSyncAuthentikSid,
      extendExpiry: hoisted.mockExtendExpiry,
      setProfileVerified: vi.fn(),
      revoke: hoisted.mockSessionRevoke,
      revokeAllForUser: hoisted.mockRevokeAllForUser,
    };
  }),
  bindAccessTokenToSession: hoisted.mockBindAccessTokenToSession,
  markAccessTokenRevoked: hoisted.mockMarkAccessTokenRevoked,
  suppressBackchannelLogout: hoisted.mockSuppressBackchannelLogout,
  isBackchannelLogoutSuppressed: hoisted.mockIsBackchannelLogoutSuppressed,
  formatLocalTimestamp: vi.fn((d: Date) =>
    new Date(d.getTime() + 7 * 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19),
  ),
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
    hoisted.mockProvisionUser.mockResolvedValue({ authentikSub: 'ak-sub' });
    hoisted.mockGetTokensForUser.mockResolvedValue({
      accessToken: 'jwt-from-authentik',
      refreshToken: 'oauth-refresh-token',
      expiresIn: 900,
    });
    hoisted.mockFindOrCreateDevice.mockResolvedValue({ id: 'device-id' });
    hoisted.mockIsProfileAndVehicleVerified.mockResolvedValue(true);
    hoisted.mockIssueTokens.mockResolvedValue({
      accessToken: 'jwt-from-authentik',
      accessTokenExpiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19),
      sessionId: 'session-id',
      sessionExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19),
    });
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
    it('rejects invalid phone numbers when verification provides no valid phone', async () => {
      const service = new UserAuthService();
      await expect(
        service.verifyOtp({ phone: 'not-a-phone', code: '123456', requestId: 'req_1' }),
      ).rejects.toMatchObject({ code: 'INVALID_PHONE', statusCode: 400 });
      expect(hoisted.mockCreateWithPhone).not.toHaveBeenCalled();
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
      expect(result.accessToken).toBe('jwt-from-authentik');
      expect(result.accessTokenExpiresAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
      expect(result.refreshToken).toBe('session-id');
      expect(result.refreshTokenExpiresAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
      expect(hoisted.mockCreateWithPhone).toHaveBeenCalledWith('+15551234567', 'telegram');
      expect(hoisted.mockProvisionUser).toHaveBeenCalledWith('+15551234567', 'new-user-id');
      expect(hoisted.mockGetTokensForUser).toHaveBeenCalledWith('ak-sub', '+15551234567');
    });

    it('provisions an Authentik user for an existing local user without authentikUserId', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'user-unprovisioned',
        phoneNumber: '+15551234567',
        loginType: 'telegram',
        role: 'user',
        userStatus: 'active',
        authentikUserId: null,
      });

      const service = new UserAuthService();
      const result = await service.verifyOtp({
        phone: '+15551234567',
        code: '123456',
        requestId: 'req_1',
        clientDeviceId: 'device-abc',
      });

      expect(hoisted.mockProvisionUser).toHaveBeenCalledWith('+15551234567', 'user-unprovisioned');
      expect(hoisted.mockGetTokensForUser).toHaveBeenCalledWith('ak-sub', '+15551234567');
      expect(result.refreshToken).toBeDefined();
    });

    it('fails the login with PROVISIONING_FAILED when Authentik user creation fails', async () => {
      hoisted.mockProvisionUser.mockResolvedValue({ authentikSub: '' });

      const service = new UserAuthService();
      await expect(
        service.verifyOtp({ phone: '+15551234567', code: '123456', requestId: 'req_1' }),
      ).rejects.toMatchObject({ code: 'PROVISIONING_FAILED', statusCode: 503 });

      expect(hoisted.mockProvisionUser).toHaveBeenCalled();
      expect(hoisted.mockGetTokensForUser).not.toHaveBeenCalled();
    });

    it('throws AUTHENTIK_ERROR when getTokensForUser fails', async () => {
      hoisted.mockGetTokensForUser.mockRejectedValue(new Error('getTokensByPassword failed'));

      const service = new UserAuthService();
      await expect(
        service.verifyOtp({ phone: '+15551234567', code: '123456', requestId: 'req_1' }),
      ).rejects.toMatchObject({ code: 'AUTHENTIK_ERROR', statusCode: 503 });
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

      const service = new UserAuthService();
      const result = await service.verifyOtp({
        phone: '+15551234567',
        code: '123456',
        requestId: 'req_1',
        clientDeviceId: 'device-abc',
      });

      expect(result.isNewUser).toBe(false);
      expect(result.state).toBe('login');
      expect(result.user.profile?.username).toBe('john');
      expect(result.accessToken).toBe('jwt-from-authentik');
      expect(result.refreshToken).toBe('session-id');
      expect(hoisted.mockCreateWithPhone).not.toHaveBeenCalled();
      expect(hoisted.mockProvisionUser).not.toHaveBeenCalled();
      expect(hoisted.mockGetTokensForUser).toHaveBeenCalledWith('authentik-1', '+15551234567');
    });

    it('returns state=resume_onboarding for an existing user without a verified profile', async () => {
      hoisted.mockIsProfileAndVehicleVerified.mockResolvedValue(false);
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
      expect(result.refreshToken).toBeDefined();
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

    it('throws INVALID_SESSION when the session record has no refreshToken', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: null,
        user: { id: 'user-1' },
      });

      const service = new UserAuthService();
      await expect(service.refreshSession('session-1')).rejects.toMatchObject({
        code: 'INVALID_SESSION',
        statusCode: 401,
      });
    });

    it('exchanges the stored OAuth2 refresh token for a new access token and rotates the stored token', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
        expiresAt: new Date('2026-08-11T06:00:00.000Z'),
        user: { id: 'user-1' },
      });
      hoisted.mockRefreshOAuthToken.mockResolvedValue({
        accessToken: 'refreshed-jwt',
        refreshToken: 'new-oauth-refresh',
        expiresIn: 1800,
      });

      const service = new UserAuthService();
      const result = await service.refreshSession('session-1');

      expect(hoisted.mockRefreshOAuthToken).toHaveBeenCalledWith('stored-oauth-refresh');
      expect(hoisted.mockUpdateRefreshToken).toHaveBeenCalledWith('session-1', 'new-oauth-refresh');
      expect(hoisted.mockBindAccessTokenToSession).toHaveBeenCalledWith(
        'refreshed-jwt',
        'session-1',
        1800,
      );
      // Re-aligns the stored sid with the newly minted token
      expect(hoisted.mockSyncAuthentikSid).toHaveBeenCalledWith('session-1', 'refreshed-jwt');
      // Sliding session: a successful refresh restarts the 30-day window and
      // the response reflects the slid expiry, not the original one
      expect(hoisted.mockExtendExpiry).toHaveBeenCalledWith('session-1');
      expect(result.state).toBe('refresh');
      expect(result.accessToken).toBe('refreshed-jwt');
      expect(result.accessTokenExpiresAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
      expect(result.refreshToken).toBe('session-1');
      // extendExpiry mock returns 2026-08-17T06:00:00Z → +7 → 13:00:00
      expect(result.refreshTokenExpiresAt).toBe('2026-08-17 13:00:00');
    });

    it('throws AUTHENTIK_ERROR when the refresh call fails — and does NOT slide the session', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
        user: { id: 'user-1' },
      });
      hoisted.mockRefreshOAuthToken.mockRejectedValue(new Error('upstream error'));

      const service = new UserAuthService();
      await expect(service.refreshSession('session-1')).rejects.toMatchObject({
        code: 'AUTHENTIK_ERROR',
        statusCode: 503,
      });
      // A failed refresh must not count as activity
      expect(hoisted.mockExtendExpiry).not.toHaveBeenCalled();
    });
  });

  describe('logout', () => {
    it('revokes only this session: its tokens and its own captured Authentik session uuid', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
        authentikSessionUuid: 'ak-session-uuid',
        userId: 'user-1',
        user: { id: 'user-1', authentikUserId: 'ak-pk-1', phoneNumber: '+15551234567' },
      });

      const service = new UserAuthService();
      await service.logout('session-1', 'presented-jwt');

      expect(hoisted.mockMarkAccessTokenRevoked).toHaveBeenCalledWith('presented-jwt');
      expect(hoisted.mockEndSession).toHaveBeenCalledWith({
        accessTokens: ['presented-jwt'],
        refreshToken: 'stored-oauth-refresh',
        sessionUuid: 'ak-session-uuid',
      });
      expect(hoisted.mockSessionRevoke).toHaveBeenCalledWith('session-1');

      // Other devices' tokens and local sessions must be untouched — no
      // user-wide identifiers may reach endSession from per-device logout
      expect(hoisted.mockPurgeUserOauthTokens).not.toHaveBeenCalled();
      expect(hoisted.mockRevokeAllForUser).not.toHaveBeenCalled();
    });

    it('also passes through the body accessToken when the call was authenticated with the session UUID', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
        userId: 'user-1',
        user: { id: 'user-1' },
      });

      const service = new UserAuthService();
      await service.logout('session-1', undefined, 'body-jwt');

      expect(hoisted.mockMarkAccessTokenRevoked).toHaveBeenCalledWith('body-jwt');
      expect(hoisted.mockEndSession).toHaveBeenCalledWith(
        expect.objectContaining({ accessTokens: ['body-jwt'] }),
      );
      expect(hoisted.mockSessionRevoke).toHaveBeenCalledWith('session-1');
    });

    it('still revokes the local session when the record cannot be loaded', async () => {
      hoisted.mockFindSessionById.mockResolvedValue(null);

      const service = new UserAuthService();
      await service.logout('session-1');

      expect(hoisted.mockEndSession).toHaveBeenCalledWith({
        accessTokens: [],
        refreshToken: undefined,
        sessionUuid: undefined,
      });
      expect(hoisted.mockSessionRevoke).toHaveBeenCalledWith('session-1');
    });
  });

  describe('logoutAllDevices', () => {
    it('sweeps Authentik sessions/tokens via endSession, purges all OAuth tokens by pk, and revokes all local sessions', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
        userId: 'user-1',
        user: { id: 'user-1', authentikUserId: 'ak-pk-1', phoneNumber: '+15551234567' },
      });

      const service = new UserAuthService();
      await service.logoutAllDevices('session-1', 'presented-jwt');

      expect(hoisted.mockMarkAccessTokenRevoked).toHaveBeenCalledWith('presented-jwt');
      expect(hoisted.mockEndSession).toHaveBeenCalledWith({
        accessTokens: ['presented-jwt'],
        username: '15551234567',
        authentikUserId: 'ak-pk-1',
      });
      expect(hoisted.mockPurgeUserOauthTokens).toHaveBeenCalledWith('ak-pk-1');
      expect(hoisted.mockRevokeAllForUser).toHaveBeenCalledWith('user-1');
      expect(hoisted.mockSessionRevoke).not.toHaveBeenCalled();
    });

    it('falls back to revoking the single session when the record cannot be loaded', async () => {
      hoisted.mockFindSessionById.mockResolvedValue(null);

      const service = new UserAuthService();
      await service.logoutAllDevices('session-1');

      expect(hoisted.mockPurgeUserOauthTokens).not.toHaveBeenCalled();
      expect(hoisted.mockRevokeAllForUser).not.toHaveBeenCalled();
      expect(hoisted.mockSessionRevoke).toHaveBeenCalledWith('session-1');
    });
  });

  describe('handleBackchannelLogout', () => {
    it('revokes exactly one session when the sid maps to an active local session', async () => {
      hoisted.mockFindByAuthentikSid.mockResolvedValue({
        id: 'session-b',
        userId: 'user-1',
        status: 'success',
      });
      hoisted.mockIsBackchannelLogoutSuppressed.mockResolvedValue(false);

      const service = new UserAuthService();
      await service.handleBackchannelLogout({ sub: 'hashed-sub-abc', sid: 'sid-b' });

      expect(hoisted.mockFindByAuthentikSid).toHaveBeenCalledWith('sid-b');
      expect(hoisted.mockSessionRevoke).toHaveBeenCalledWith('session-b');
      // Precise sid path must never escalate to all-device revocation
      expect(hoisted.mockRevokeAllForUser).not.toHaveBeenCalled();
      expect(hoisted.mockFindByAuthentikSub).not.toHaveBeenCalled();
    });

    it('ignores a stale notification whose sid session is already revoked — no sub fallback', async () => {
      hoisted.mockFindByAuthentikSid.mockResolvedValue({
        id: 'session-b',
        userId: 'user-1',
        status: 'unauth',
      });

      const service = new UserAuthService();
      await service.handleBackchannelLogout({ sub: 'hashed-sub-abc', sid: 'sid-b' });

      expect(hoisted.mockSessionRevoke).not.toHaveBeenCalled();
      expect(hoisted.mockRevokeAllForUser).not.toHaveBeenCalled();
      expect(hoisted.mockFindByAuthentikSub).not.toHaveBeenCalled();
    });

    it('ignores a sid notification during the self-inflicted suppress window', async () => {
      hoisted.mockFindByAuthentikSid.mockResolvedValue({
        id: 'session-b',
        userId: 'user-1',
        status: 'success',
      });
      hoisted.mockIsBackchannelLogoutSuppressed.mockResolvedValue(true);

      const service = new UserAuthService();
      await service.handleBackchannelLogout({ sid: 'sid-b' });

      expect(hoisted.mockSessionRevoke).not.toHaveBeenCalled();
    });

    it('falls back to user-wide revocation via sub when the sid was never seen (pre-capture token)', async () => {
      hoisted.mockFindByAuthentikSid.mockResolvedValue(null);
      hoisted.mockFindByAuthentikSub.mockResolvedValue({ id: 'user-1' });
      hoisted.mockIsBackchannelLogoutSuppressed.mockResolvedValue(false);

      const service = new UserAuthService();
      await service.handleBackchannelLogout({ sub: 'hashed-sub-abc', sid: 'unknown-sid' });

      expect(hoisted.mockFindByAuthentikSub).toHaveBeenCalledWith('hashed-sub-abc');
      expect(hoisted.mockRevokeAllForUser).toHaveBeenCalledWith('user-1');
    });

    it('revokes all local sessions via sub when no sid is present', async () => {
      hoisted.mockFindByAuthentikSub.mockResolvedValue({ id: 'user-1' });
      hoisted.mockIsBackchannelLogoutSuppressed.mockResolvedValue(false);

      const service = new UserAuthService();
      await service.handleBackchannelLogout({ sub: 'hashed-sub-abc' });

      expect(hoisted.mockRevokeAllForUser).toHaveBeenCalledWith('user-1');
    });

    it('ignores the sub-path echo of our own logout (suppressed)', async () => {
      hoisted.mockFindByAuthentikSub.mockResolvedValue({ id: 'user-1' });
      hoisted.mockIsBackchannelLogoutSuppressed.mockResolvedValue(true);

      const service = new UserAuthService();
      await service.handleBackchannelLogout({ sub: 'hashed-sub-abc' });

      expect(hoisted.mockRevokeAllForUser).not.toHaveBeenCalled();
    });

    it('does nothing when no local user matches the sub', async () => {
      hoisted.mockFindByAuthentikSub.mockResolvedValue(null);

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new UserAuthService();
      await service.handleBackchannelLogout({ sub: 'unknown-sub' });

      expect(hoisted.mockRevokeAllForUser).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });
  });
});
