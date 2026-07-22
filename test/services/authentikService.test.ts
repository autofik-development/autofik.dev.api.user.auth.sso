import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  mockUserRepo: { update: vi.fn(async () => undefined) },
  mockLoginUserByPhone: vi.fn(),
  mockSetUserPassword: vi.fn(async () => undefined),
  mockGetAuthCodeViaRecovery: vi.fn(),
  mockExchangeAuthCode: vi.fn(),
  mockRefreshOAuthToken: vi.fn(),
  mockSetUserAttributes: vi.fn(),
  mockAddUserToGroup: vi.fn(),
  mockRevokeToken: vi.fn(async () => ({ success: true })),
  mockDeleteUserSessions: vi.fn(async () => ({ success: true, deleted: 0, total: 0 })),
  mockDeleteUserOauthTokens: vi.fn(async () => ({ success: true, deleted: 0, total: 0 })),
  mockFindNewestSessionUuid: vi.fn(
    async (): Promise<{ success: boolean; uuid?: string; error?: string }> => ({
      success: true,
      uuid: 'sess-uuid-1',
    }),
  ),
  mockDeleteSessionByUuid: vi.fn(async () => ({ success: true })),
}));

vi.mock('../../src/config/postgresqlConfigs', () => ({
  AppDataSource: { getRepository: vi.fn(() => hoisted.mockUserRepo) },
}));

vi.mock('../../src/config/authentikConfigs', () => ({
  AuthentikClient: vi.fn().mockImplementation(function () {
    return {
      loginUserByPhone: hoisted.mockLoginUserByPhone,
      setUserPassword: hoisted.mockSetUserPassword,
      getAuthCodeViaRecovery: hoisted.mockGetAuthCodeViaRecovery,
      exchangeAuthCode: hoisted.mockExchangeAuthCode,
      refreshOAuthToken: hoisted.mockRefreshOAuthToken,
      setUserAttributes: hoisted.mockSetUserAttributes,
      addUserToGroup: hoisted.mockAddUserToGroup,
      revokeToken: hoisted.mockRevokeToken,
      deleteUserSessions: hoisted.mockDeleteUserSessions,
      deleteUserOauthTokens: hoisted.mockDeleteUserOauthTokens,
      findNewestSessionUuid: hoisted.mockFindNewestSessionUuid,
      deleteSessionByUuid: hoisted.mockDeleteSessionByUuid,
    };
  }),
}));

import { AuthentikServiceUtiles } from '../../src/utils/authentikUtiles';

describe('AuthentikServiceUtiles', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.AUTHENTIK_URL = 'https://authentik.example.com';
    process.env.AUTHENTIK_CLIENT_ID = 'client-id';
    process.env.AUTHENTIK_CLIENT_SECRET = 'client-secret';
    process.env.AUTHENTIK_REDIRECT_URI = 'https://app.example.com/callback';
    process.env.AUTHENTIK_API_TOKEN = 'api-token';
  });

  describe('provisionUser', () => {
    it('creates an Authentik user and saves the authentikUserId', async () => {
      hoisted.mockLoginUserByPhone.mockResolvedValue({ success: true, user: { pk: 42 }, isNew: true });

      const service = new AuthentikServiceUtiles();
      const result = await service.provisionUser('+15551234567', 'user-uuid-1');

      expect(hoisted.mockLoginUserByPhone).toHaveBeenCalledWith(
        '15551234567',
        '15551234567@phone.autofik.dev',
        expect.any(String),
      );
      expect(hoisted.mockUserRepo.update).toHaveBeenCalledWith('user-uuid-1', { authentikUserId: '42' });
      expect(result).toEqual({ authentikSub: '42' });
    });

    it('strips the leading + from the phone number before calling loginUserByPhone', async () => {
      hoisted.mockLoginUserByPhone.mockResolvedValue({ success: true, user: { pk: 99 } });

      const service = new AuthentikServiceUtiles();
      await service.provisionUser('+62812345678', 'user-1');

      expect(hoisted.mockLoginUserByPhone).toHaveBeenCalledWith(
        '62812345678',
        '62812345678@phone.autofik.dev',
        expect.any(String),
      );
    });

    it('returns empty authentikSub and warns when loginUserByPhone reports failure', async () => {
      hoisted.mockLoginUserByPhone.mockResolvedValue({ success: false, error: 'service unavailable' });

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new AuthentikServiceUtiles();
      const result = await service.provisionUser('+15551234567', 'user-uuid-2');

      expect(result).toEqual({ authentikSub: '' });
      expect(hoisted.mockUserRepo.update).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('user-uuid-2'));
      warnSpy.mockRestore();
    });

    it('returns empty authentikSub when loginUserByPhone throws unexpectedly', async () => {
      hoisted.mockLoginUserByPhone.mockRejectedValue(new Error('network timeout'));

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new AuthentikServiceUtiles();
      const result = await service.provisionUser('+15551234567', 'user-uuid-3');

      expect(result).toEqual({ authentikSub: '' });
      expect(hoisted.mockUserRepo.update).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });
  });

  describe('getTokensForUser', () => {
    it('sets a fresh password then obtains tokens via recovery-link authorization code flow', async () => {
      hoisted.mockGetAuthCodeViaRecovery.mockResolvedValue({
        code: 'auth-code-xyz',
        codeVerifier: 'verifier-abc',
      });
      hoisted.mockExchangeAuthCode.mockResolvedValue({
        accessToken: 'access-tok',
        refreshToken: 'refresh-tok',
        expiresIn: 900,
      });

      const service = new AuthentikServiceUtiles();
      const result = await service.getTokensForUser('pk-42', '+6281234567');

      expect(hoisted.mockSetUserPassword).toHaveBeenCalledWith('pk-42', expect.any(String));
      expect(hoisted.mockGetAuthCodeViaRecovery).toHaveBeenCalledWith('pk-42', expect.any(String), '6281234567', expect.any(String));
      expect(hoisted.mockExchangeAuthCode).toHaveBeenCalledWith('auth-code-xyz', 'verifier-abc');
      // Also captures the Authentik session this login created (for
      // per-device session deletion at logout)
      expect(hoisted.mockFindNewestSessionUuid).toHaveBeenCalledWith('6281234567', 'pk-42');
      expect(result).toEqual({
        accessToken: 'access-tok',
        refreshToken: 'refresh-tok',
        expiresIn: 900,
        sessionUuid: 'sess-uuid-1',
      });
    });

    it('returns tokens without a sessionUuid when session capture fails (best-effort)', async () => {
      hoisted.mockGetAuthCodeViaRecovery.mockResolvedValue({ code: 'c', codeVerifier: 'v' });
      hoisted.mockExchangeAuthCode.mockResolvedValue({
        accessToken: 'access-tok',
        refreshToken: 'refresh-tok',
        expiresIn: 900,
      });
      hoisted.mockFindNewestSessionUuid.mockResolvedValue({ success: false, error: 'api down' });

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new AuthentikServiceUtiles();
      const result = await service.getTokensForUser('pk-42', '+6281234567');

      expect(result.accessToken).toBe('access-tok');
      expect(result.sessionUuid).toBeUndefined();
      warnSpy.mockRestore();
    });

    it('propagates errors from getAuthCodeViaRecovery', async () => {
      hoisted.mockGetAuthCodeViaRecovery.mockRejectedValue(new Error('flow executor step limit exceeded'));

      const service = new AuthentikServiceUtiles();
      await expect(service.getTokensForUser('pk-42', '+6281234567')).rejects.toThrow(
        'flow executor step limit exceeded',
      );
    });
  });

  describe('setProfileVerified', () => {
    it('calls setUserAttributes with profile_verified: true', async () => {
      hoisted.mockSetUserAttributes.mockResolvedValue(undefined);

      const service = new AuthentikServiceUtiles();
      await service.setProfileVerified('pk-42');

      expect(hoisted.mockSetUserAttributes).toHaveBeenCalledWith('pk-42', { profile_verified: true });
    });
  });

  describe('assignRoleGroup', () => {
    it('calls addUserToGroup with the given pk and group name', async () => {
      hoisted.mockAddUserToGroup.mockResolvedValue(undefined);

      const service = new AuthentikServiceUtiles();
      await service.assignRoleGroup('pk-42', 'mechanic');

      expect(hoisted.mockAddUserToGroup).toHaveBeenCalledWith('pk-42', 'mechanic');
    });
  });

  describe('refreshOAuthToken', () => {
    it('delegates to the client and returns new tokens', async () => {
      hoisted.mockRefreshOAuthToken.mockResolvedValue({
        accessToken: 'new-access',
        refreshToken: 'new-refresh',
        expiresIn: 1800,
      });

      const service = new AuthentikServiceUtiles();
      const result = await service.refreshOAuthToken('old-refresh-token');

      expect(hoisted.mockRefreshOAuthToken).toHaveBeenCalledWith('old-refresh-token');
      expect(result).toEqual({ accessToken: 'new-access', refreshToken: 'new-refresh', expiresIn: 1800 });
    });
  });

  describe('endSession', () => {
    it('revokes each access token, revokes the refresh token, and sweeps login sessions', async () => {
      const service = new AuthentikServiceUtiles();
      await service.endSession({
        accessTokens: ['access-jwt-1', 'access-jwt-2'],
        refreshToken: 'refresh-tok',
        username: '15551234567',
        authentikUserId: 'pk-42',
      });

      expect(hoisted.mockRevokeToken).toHaveBeenCalledWith('access-jwt-1', 'access_token');
      expect(hoisted.mockRevokeToken).toHaveBeenCalledWith('access-jwt-2', 'access_token');
      expect(hoisted.mockRevokeToken).toHaveBeenCalledWith('refresh-tok', 'refresh_token');
      expect(hoisted.mockDeleteUserSessions).toHaveBeenCalledWith('15551234567', 'pk-42');
    });

    it('deletes exactly one session when a sessionUuid is given — never the user-wide sweep', async () => {
      const service = new AuthentikServiceUtiles();
      await service.endSession({
        accessTokens: ['access-jwt'],
        refreshToken: 'refresh-tok',
        sessionUuid: 'sess-uuid-1',
        username: '15551234567',
        authentikUserId: 'pk-42',
      });

      expect(hoisted.mockDeleteSessionByUuid).toHaveBeenCalledWith('sess-uuid-1');
      expect(hoisted.mockDeleteUserSessions).not.toHaveBeenCalled();
    });

    it('revokes exactly the access tokens it is given', async () => {
      const service = new AuthentikServiceUtiles();
      await service.endSession({ accessTokens: ['access-jwt'] });

      expect(hoisted.mockRevokeToken).toHaveBeenCalledTimes(1);
      expect(hoisted.mockRevokeToken).toHaveBeenCalledWith('access-jwt', 'access_token');
    });

    it('skips the refresh-token revoke when none is given', async () => {
      const service = new AuthentikServiceUtiles();
      await service.endSession({});

      expect(hoisted.mockRevokeToken).not.toHaveBeenCalled();
      expect(hoisted.mockDeleteUserSessions).not.toHaveBeenCalled();
    });

    it('skips the session sweep unless both username and authentikUserId are given', async () => {
      const service = new AuthentikServiceUtiles();
      await service.endSession({ username: '15551234567' });
      await service.endSession({ authentikUserId: 'pk-42' });

      expect(hoisted.mockDeleteUserSessions).not.toHaveBeenCalled();
    });

    it('does not let one failing step block the others', async () => {
      hoisted.mockRevokeToken.mockRejectedValueOnce(new Error('authentik down'));

      const service = new AuthentikServiceUtiles();
      await service.endSession({
        accessTokens: ['access-jwt'],
        refreshToken: 'refresh-tok',
        username: '15551234567',
        authentikUserId: 'pk-42',
      });

      expect(hoisted.mockRevokeToken).toHaveBeenCalledWith('refresh-tok', 'refresh_token');
      expect(hoisted.mockDeleteUserSessions).toHaveBeenCalledWith('15551234567', 'pk-42');
    });
  });
});
