import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => {
  const mockRepo = {
    update: vi.fn(async () => undefined),
  };
  const mockRegisterUser = vi.fn();
  return { mockRepo, mockRegisterUser };
});

vi.mock('../../src/database/config', () => ({
  AppDataSource: { getRepository: vi.fn(() => hoisted.mockRepo) },
}));

vi.mock('../../src/config/authentikConfigs', () => ({
  AuthentikClient: vi.fn().mockImplementation(function () {
    return { registerUser: hoisted.mockRegisterUser };
  }),
}));

import { AuthentikService } from '../../src/services/authentikService';

describe('AuthentikService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.AUTHENTIK_URL = 'https://authentik.example.com';
    process.env.AUTHENTIK_CLIENT_ID = 'client-id';
    process.env.AUTHENTIK_CLIENT_SECRET = 'client-secret';
    process.env.AUTHENTIK_REDIRECT_URI = 'https://app.example.com/callback';
    process.env.AUTHENTIK_API_TOKEN = 'api-token';
  });

  describe('provisionUser', () => {
    it('calls registerUser with stripped phone and phone-email, updates the user record', async () => {
      hoisted.mockRegisterUser.mockResolvedValue({
        success: true,
        user: { pk: 42, username: '15551234567' },
        isNew: true,
      });

      const service = new AuthentikService();
      const result = await service.provisionUser('+15551234567', 'user-uuid-1');

      expect(hoisted.mockRegisterUser).toHaveBeenCalledWith(
        '15551234567',
        '15551234567@phone.autofik.dev',
        expect.any(String),
      );
      expect(hoisted.mockRepo.update).toHaveBeenCalledWith('user-uuid-1', { authentikUserId: '42' });
      expect(result).toEqual({ authentikSub: '42' });
    });

    it('updates the user record when Authentik returns isNew: false (existing Authentik user)', async () => {
      hoisted.mockRegisterUser.mockResolvedValue({
        success: true,
        user: { pk: 99, username: '15551234567' },
        isNew: false,
      });

      const service = new AuthentikService();
      const result = await service.provisionUser('+15551234567', 'user-uuid-2');

      expect(hoisted.mockRepo.update).toHaveBeenCalledWith('user-uuid-2', { authentikUserId: '99' });
      expect(result).toEqual({ authentikSub: '99' });
    });

    it('returns empty string and does not update the user when Authentik reports failure', async () => {
      hoisted.mockRegisterUser.mockResolvedValue({ success: false, error: 'service unavailable' });

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new AuthentikService();
      const result = await service.provisionUser('+15551234567', 'user-uuid-3');

      expect(result).toEqual({ authentikSub: '' });
      expect(hoisted.mockRepo.update).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('user-uuid-3'));
      warnSpy.mockRestore();
    });

    it('returns empty string when registerUser throws unexpectedly', async () => {
      hoisted.mockRegisterUser.mockRejectedValue(new Error('network timeout'));

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new AuthentikService();
      const result = await service.provisionUser('+15551234567', 'user-uuid-4');

      expect(result).toEqual({ authentikSub: '' });
      expect(hoisted.mockRepo.update).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });
  });
});
