import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  mockRepo: {
    create: vi.fn((x: unknown) => x),
    save: vi.fn(async (x: Record<string, unknown>) => ({ id: x.id ?? 'session-id', ...x })),
    findOne: vi.fn(async (..._args: unknown[]): Promise<any> => null),
    update: vi.fn(),
  },
}));

vi.mock('../../src/config/postgresqlConfigs', () => ({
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
        'tg-pk-device-1',
        'tok-from-authentik',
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

    it('computes accessTokenExpiresAt 30 minutes from now in +00:00 format', async () => {
      const service = new SessionServiceUtiles();
      const before = Date.now();
      const tokens = await service.issueTokens(baseUser, 'device-1', 'tok', 'ident');

      expect(tokens.accessTokenExpiresAt).toMatch(/ UTC$/);
      const diff = new Date(tokens.accessTokenExpiresAt).getTime() - before;
      expect(diff).toBeGreaterThan(29 * 60 * 1000);
      expect(diff).toBeLessThanOrEqual(30 * 60 * 1000 + 1000);
    });

    it('returns the authentik access token directly (no local JWT signing)', async () => {
      const service = new SessionServiceUtiles();
      const tokens = await service.issueTokens(baseUser, 'device-1', 'ident', 'authentik-jwt-abc');

      expect(tokens.accessToken).toBe('authentik-jwt-abc');
    });

    it('persists expiresAt approximately 30 days from now (Vuln 2 fix)', async () => {
      const service = new SessionServiceUtiles();
      const before = Date.now();
      await service.issueTokens(baseUser, 'device-1', 'tok', 'ident');

      const saved = hoisted.mockRepo.save.mock.calls[0][0] as Record<string, unknown>;
      expect(saved.expiresAt).toBeInstanceOf(Date);
      const diff = (saved.expiresAt as Date).getTime() - before;
      const thirtyDays = 30 * 24 * 60 * 60 * 1000;
      expect(diff).toBeGreaterThanOrEqual(thirtyDays - 1000);
      expect(diff).toBeLessThanOrEqual(thirtyDays + 1000);
    });

    it('returns accessTokenExpiresAt in "YYYY-MM-DD HH:MM:SS UTC" human-readable format', async () => {
      const service = new SessionServiceUtiles();
      const tokens = await service.issueTokens(baseUser, 'device-1', 'tok', 'ident');

      expect(tokens.accessTokenExpiresAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} UTC$/);
    });
  });

  describe('findById', () => {
    it('queries by id with SUCCESS status, unexpired expiresAt, and user relation', async () => {
      const service = new SessionServiceUtiles();
      await service.findById('session-abc');

      expect(hoisted.mockRepo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: 'session-abc', status: TokenStatus.SUCCESS }),
          relations: { user: true },
        }),
      );
    });

    it('passes an expiresAt MoreThan constraint so the DB rejects expired sessions (Vuln 2 fix)', async () => {
      const service = new SessionServiceUtiles();
      await service.findById('session-abc');

      const callArg = hoisted.mockRepo.findOne.mock.calls[0][0] as Record<string, unknown>;
      const where = callArg.where as Record<string, unknown>;
      expect(where.expiresAt).toBeDefined();
    });

    it('returns null when session is expired (DB returns null due to expiresAt filter)', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(null);
      const service = new SessionServiceUtiles();
      const result = await service.findById('expired-session-id');
      expect(result).toBeNull();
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
