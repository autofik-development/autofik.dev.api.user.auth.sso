import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  mockRepo: {
    create: vi.fn((x: unknown) => x),
    save: vi.fn(async (x: Record<string, unknown>) => ({ id: x.id ?? 'session-id', ...x })),
    findOne: vi.fn(async (..._args: unknown[]): Promise<any> => null),
    update: vi.fn(),
  },
}));

vi.mock('../../src/database/config', () => ({
  AppDataSource: { getRepository: vi.fn(() => hoisted.mockRepo) },
}));

import { TokenStatus } from '../../src/enum';
import { SessionServiceUtiles } from '../../src/utils/sessionUtiles';

const baseUser = { id: 'user-1', role: 'user' } as any;

describe('SessionServiceUtiles', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockRepo.create.mockImplementation((x: unknown) => x);
    hoisted.mockRepo.save.mockImplementation(async (x: Record<string, unknown>) => ({
      id: x.id ?? 'session-id',
      ...x,
    }));
    hoisted.mockRepo.findOne.mockResolvedValue(null);
  });

  describe('issueTokens', () => {
    it('stores the appPasswordIdentifier as refreshToken and returns session data', async () => {
      const service = new SessionServiceUtiles();
      const tokens = await service.issueTokens(
        baseUser,
        'device-1',
        'tok-from-authentik',
        'tg-pk-device-1',
      );

      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-1',
          deviceId: 'device-1',
          refreshToken: 'tg-pk-device-1',
          otpVerify: true,
          status: TokenStatus.SUCCESS,
        }),
      );
      expect(tokens.accessToken).toBe('tok-from-authentik');
      expect(tokens.sessionId).toBe('session-id');
    });

    it('reuses an existing session record for the same user/device', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue({
        id: 'existing-session',
        userId: 'user-1',
        deviceId: 'device-1',
        status: TokenStatus.UNAUTH,
      });

      const service = new SessionServiceUtiles();
      const tokens = await service.issueTokens(baseUser, 'device-1', 'tok', 'tg-pk-device-1');

      expect(hoisted.mockRepo.create).not.toHaveBeenCalled();
      expect(tokens.sessionId).toBe('existing-session');
    });

    it('sets profileVerify when opt is true', async () => {
      const service = new SessionServiceUtiles();
      await service.issueTokens(baseUser, 'device-1', 'tok', 'ident', { profileVerify: true });

      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ profileVerify: true }),
      );
    });

    it('defaults profileVerify to false for a new session', async () => {
      const service = new SessionServiceUtiles();
      await service.issueTokens(baseUser, 'device-1', 'tok', 'ident');

      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ profileVerify: false }),
      );
    });

    it('computes accessTokenExpiresAt 30 minutes from now', async () => {
      const service = new SessionServiceUtiles();
      const before = Date.now();
      const tokens = await service.issueTokens(baseUser, 'device-1', 'tok', 'ident');

      const diff = tokens.accessTokenExpiresAt.getTime() - before;
      expect(diff).toBeGreaterThan(29 * 60 * 1000);
      expect(diff).toBeLessThanOrEqual(30 * 60 * 1000 + 1000);
    });

    it('returns the authentik access token directly (no local JWT signing)', async () => {
      const service = new SessionServiceUtiles();
      const tokens = await service.issueTokens(baseUser, 'device-1', 'authentik-jwt-abc', 'ident');

      expect(tokens.accessToken).toBe('authentik-jwt-abc');
    });
  });

  describe('findById', () => {
    it('queries by id with SUCCESS status and user relation', async () => {
      const service = new SessionServiceUtiles();
      await service.findById('session-abc');

      expect(hoisted.mockRepo.findOne).toHaveBeenCalledWith({
        where: { id: 'session-abc', status: TokenStatus.SUCCESS },
        relations: { user: true },
      });
    });

    it('returns null when no record is found', async () => {
      const service = new SessionServiceUtiles();
      const result = await service.findById('no-such-id');
      expect(result).toBeNull();
    });

    it('returns the record when found', async () => {
      const record = { id: 'session-abc', userId: 'user-1', status: TokenStatus.SUCCESS };
      hoisted.mockRepo.findOne.mockResolvedValue(record);

      const service = new SessionServiceUtiles();
      const result = await service.findById('session-abc');
      expect(result).toEqual(record);
    });
  });

  describe('setProfileVerified', () => {
    it('updates the session record with profileVerify: true', async () => {
      const service = new SessionServiceUtiles();
      await service.setProfileVerified('session-1');
      expect(hoisted.mockRepo.update).toHaveBeenCalledWith('session-1', { profileVerify: true });
    });
  });

  describe('revoke', () => {
    it('sets the session status to UNAUTH', async () => {
      const service = new SessionServiceUtiles();
      await service.revoke('session-1');
      expect(hoisted.mockRepo.update).toHaveBeenCalledWith('session-1', {
        status: TokenStatus.UNAUTH,
      });
    });
  });
});
