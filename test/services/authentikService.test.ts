import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  mockUserRepo: { update: vi.fn(async () => undefined) },
  mockLoginUserByPhone: vi.fn(),
  mockCreateAppPassword: vi.fn(),
  mockGetAppPasswordKey: vi.fn(),
  mockDeleteAppPassword: vi.fn(),
  mockMintToken: vi.fn(),
  mockSetUserAttributes: vi.fn(),
  mockAddUserToGroup: vi.fn(),
}));

vi.mock('../../src/database/config', () => ({
  AppDataSource: { getRepository: vi.fn(() => hoisted.mockUserRepo) },
}));

vi.mock('../../src/config/authentikConfigs', () => ({
  AuthentikClient: vi.fn().mockImplementation(function () {
    return {
      loginUserByPhone: hoisted.mockLoginUserByPhone,
      createAppPassword: hoisted.mockCreateAppPassword,
      getAppPasswordKey: hoisted.mockGetAppPasswordKey,
      deleteAppPassword: hoisted.mockDeleteAppPassword,
      mintToken: hoisted.mockMintToken,
      setUserAttributes: hoisted.mockSetUserAttributes,
      addUserToGroup: hoisted.mockAddUserToGroup,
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
    it('creates app password and updates user with authentikUserId', async () => {
      hoisted.mockLoginUserByPhone.mockResolvedValue({
        success: true,
        user: { pk: 42 },
        isNew: true,
      });
      hoisted.mockCreateAppPassword.mockResolvedValue({
        success: true,
        identifier: 'tg-42-device-1',
        key: 'secret-key',
      });

      const service = new AuthentikServiceUtiles();
      const result = await service.provisionUser('+15551234567', 'user-uuid-1', 'device-1');

      expect(hoisted.mockLoginUserByPhone).toHaveBeenCalledWith(
        '15551234567',
        '15551234567@phone.autofik.dev',
        expect.any(String),
      );
      expect(hoisted.mockCreateAppPassword).toHaveBeenCalledWith('42', 'device-1');
      expect(hoisted.mockUserRepo.update).toHaveBeenCalledWith('user-uuid-1', {
        authentikUserId: '42',
      });
      expect(result).toEqual({
        authentikSub: '42',
        appPasswordIdentifier: 'tg-42-device-1',
        appPasswordKey: 'secret-key',
      });
    });

    it('strips the leading + from the phone number before calling loginUserByPhone', async () => {
      hoisted.mockLoginUserByPhone.mockResolvedValue({
        success: true,
        user: { pk: 99 },
      });
      hoisted.mockCreateAppPassword.mockResolvedValue({
        success: true,
        identifier: 'tg-99-d',
        key: 'k',
      });

      const service = new AuthentikServiceUtiles();
      await service.provisionUser('+62812345678', 'user-1', 'd');

      expect(hoisted.mockLoginUserByPhone).toHaveBeenCalledWith(
        '62812345678',
        '62812345678@phone.autofik.dev',
        expect.any(String),
      );
    });

    it('returns empty strings when loginUserByPhone reports failure', async () => {
      hoisted.mockLoginUserByPhone.mockResolvedValue({
        success: false,
        error: 'service unavailable',
      });

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new AuthentikServiceUtiles();
      const result = await service.provisionUser('+15551234567', 'user-uuid-2', 'device-1');

      expect(result).toEqual({
        authentikSub: '',
        appPasswordIdentifier: '',
        appPasswordKey: '',
      });
      expect(hoisted.mockUserRepo.update).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('user-uuid-2'));
      warnSpy.mockRestore();
    });

    it('returns empty strings when loginUserByPhone throws unexpectedly', async () => {
      hoisted.mockLoginUserByPhone.mockRejectedValue(new Error('network timeout'));

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new AuthentikServiceUtiles();
      const result = await service.provisionUser('+15551234567', 'user-uuid-3', 'device-1');

      expect(result).toEqual({
        authentikSub: '',
        appPasswordIdentifier: '',
        appPasswordKey: '',
      });
      expect(hoisted.mockUserRepo.update).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('returns authentikSub but empty password fields when createAppPassword fails, and logs a warning', async () => {
      hoisted.mockLoginUserByPhone.mockResolvedValue({
        success: true,
        user: { pk: 42 },
        isNew: true,
      });
      hoisted.mockCreateAppPassword.mockResolvedValue({
        success: false,
        error: 'server error',
      });

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new AuthentikServiceUtiles();
      const result = await service.provisionUser('+15551234567', 'user-1', 'device-1');

      expect(result).toEqual({
        authentikSub: '42',
        appPasswordIdentifier: '',
        appPasswordKey: '',
      });
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('server error'));
      warnSpy.mockRestore();
    });
  });

  describe('getOrCreateAppPassword', () => {
    it('returns the existing key without creating a new password when identifier is found', async () => {
      hoisted.mockGetAppPasswordKey.mockResolvedValue({ success: true, key: 'existing-key' });

      const service = new AuthentikServiceUtiles();
      const result = await service.getOrCreateAppPassword('42', 'device-1');

      expect(result).toEqual({ identifier: 'tg-42-device-1', key: 'existing-key' });
      expect(hoisted.mockCreateAppPassword).not.toHaveBeenCalled();
    });

    it('creates a new app password when getAppPasswordKey returns success: false', async () => {
      hoisted.mockGetAppPasswordKey.mockResolvedValue({ success: false, error: 'Not found' });
      hoisted.mockCreateAppPassword.mockResolvedValue({
        success: true,
        identifier: 'tg-42-device-1',
        key: 'new-key',
      });

      const service = new AuthentikServiceUtiles();
      const result = await service.getOrCreateAppPassword('42', 'device-1');

      expect(hoisted.mockCreateAppPassword).toHaveBeenCalledWith('42', 'device-1');
      expect(result).toEqual({ identifier: 'tg-42-device-1', key: 'new-key' });
    });

    it('throws when both getAppPasswordKey and createAppPassword fail', async () => {
      hoisted.mockGetAppPasswordKey.mockResolvedValue({ success: false, error: 'Not found' });
      hoisted.mockCreateAppPassword.mockResolvedValue({ success: false, error: 'server error' });

      const service = new AuthentikServiceUtiles();
      await expect(service.getOrCreateAppPassword('42', 'device-1')).rejects.toThrow(
        'Failed to create app password',
      );
    });
  });

  describe('setProfileVerified', () => {
    it('calls setUserAttributes with profile_verified: true', async () => {
      hoisted.mockSetUserAttributes.mockResolvedValue(undefined);

      const service = new AuthentikServiceUtiles();
      await service.setProfileVerified('pk-42');

      expect(hoisted.mockSetUserAttributes).toHaveBeenCalledWith('pk-42', {
        profile_verified: true,
      });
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

  describe('deleteAppPassword', () => {
    it('delegates to the client deleteAppPassword method', async () => {
      hoisted.mockDeleteAppPassword.mockResolvedValue(undefined);

      const service = new AuthentikServiceUtiles();
      await service.deleteAppPassword('tg-42-device-1');

      expect(hoisted.mockDeleteAppPassword).toHaveBeenCalledWith('tg-42-device-1');
    });
  });

  describe('refreshAccessToken', () => {
    it('fetches the key by identifier then mints a new token using the stripped phone as username', async () => {
      hoisted.mockGetAppPasswordKey.mockResolvedValue({ success: true, key: 'secret-key' });
      hoisted.mockMintToken.mockResolvedValue({ accessToken: 'new-tok', expiresIn: 1800 });

      const service = new AuthentikServiceUtiles();
      const result = await service.refreshAccessToken('tg-42-device-1', '+15551234567');

      expect(hoisted.mockGetAppPasswordKey).toHaveBeenCalledWith('tg-42-device-1');
      // mintToken receives the username with + stripped
      expect(hoisted.mockMintToken).toHaveBeenCalledWith('15551234567', 'secret-key');
      expect(result).toEqual({ accessToken: 'new-tok', expiresIn: 1800 });
    });

    it('throws when getAppPasswordKey returns success: false', async () => {
      hoisted.mockGetAppPasswordKey.mockResolvedValue({ success: false, error: 'not found' });

      const service = new AuthentikServiceUtiles();
      await expect(
        service.refreshAccessToken('tg-42-device-1', '+15551234567'),
      ).rejects.toThrow('Failed to retrieve app password key');
    });
  });

  describe('mintToken', () => {
    it('strips the leading + before passing the username to the client', async () => {
      hoisted.mockMintToken.mockResolvedValue({ accessToken: 'tok', expiresIn: 900 });

      const service = new AuthentikServiceUtiles();
      await service.mintToken('+6281234', 'app-pw-key');

      expect(hoisted.mockMintToken).toHaveBeenCalledWith('6281234', 'app-pw-key');
    });

    it('passes a phone number without + unchanged', async () => {
      hoisted.mockMintToken.mockResolvedValue({ accessToken: 'tok', expiresIn: 900 });

      const service = new AuthentikServiceUtiles();
      await service.mintToken('6281234', 'app-pw-key');

      expect(hoisted.mockMintToken).toHaveBeenCalledWith('6281234', 'app-pw-key');
    });
  });
});
