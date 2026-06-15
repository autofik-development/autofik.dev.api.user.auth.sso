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

import jwt from 'jsonwebtoken';
import { UserRole } from '../../src/entities/user';
import { TokenStatus } from '../../src/entities/userVerifyToken';
import { SessionService } from '../../src/services/sessionService';

const baseUser = { id: 'user-1', role: UserRole.USER } as Parameters<
  SessionService['issueTokens']
>[0];

describe('SessionService', () => {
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
    it('signs a JWT access token containing the session payload', async () => {
      const service = new SessionService();
      const tokens = await service.issueTokens(baseUser, 'device-1');

      const decoded = jwt.verify(tokens.accessToken, 'test-jwt-secret');
      expect(decoded).toMatchObject({
        sub: 'user-1',
        deviceId: 'device-1',
        role: UserRole.USER,
        sessionId: 'session-id',
      });
    });

    it('persists a hashed refresh token and marks the session verified', async () => {
      const service = new SessionService();
      const tokens = await service.issueTokens(baseUser, 'device-1', { profileVerify: true });

      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-1',
          deviceId: 'device-1',
          otpVerify: true,
          profileVerify: true,
          status: TokenStatus.SUCCESS,
        }),
      );
      expect(tokens.refreshToken).toMatch(/^[0-9a-f]{80}$/);
    });

    it('reuses an existing verify_token record for the same user/device', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue({
        id: 'existing-session',
        userId: 'user-1',
        deviceId: 'device-1',
        otpVerify: false,
        profileVerify: false,
        status: TokenStatus.UNAUTH,
      });

      const service = new SessionService();
      const tokens = await service.issueTokens(baseUser, 'device-1');

      expect(hoisted.mockRepo.create).not.toHaveBeenCalled();
      expect(tokens.sessionId).toBe('existing-session');
    });

    it('computes access/refresh expiry timestamps from the configured durations', async () => {
      const service = new SessionService();
      const before = Date.now();
      const tokens = await service.issueTokens(baseUser, 'device-1');

      const accessDiff = tokens.accessTokenExpiresAt.getTime() - before;
      const refreshDiff = tokens.refreshTokenExpiresAt.getTime() - before;

      expect(accessDiff).toBeGreaterThan(15 * 60 * 1000 - 1000);
      expect(accessDiff).toBeLessThanOrEqual(15 * 60 * 1000 + 1000);
      expect(refreshDiff).toBeGreaterThan(7 * 24 * 60 * 60 * 1000 - 1000);
      expect(refreshDiff).toBeLessThanOrEqual(7 * 24 * 60 * 60 * 1000 + 1000);
    });
  });

  describe('verifyAccessToken', () => {
    it('throws on an invalid token', () => {
      const service = new SessionService();
      expect(() => service.verifyAccessToken('not-a-token')).toThrow();
    });

    it('returns the payload for a token signed with the configured secret', () => {
      const token = jwt.sign(
        { sub: 'user-1', deviceId: 'device-1', role: 'user', sessionId: 'session-1' },
        'test-jwt-secret',
      );

      const service = new SessionService();
      const payload = service.verifyAccessToken(token);

      expect(payload).toMatchObject({
        sub: 'user-1',
        deviceId: 'device-1',
        sessionId: 'session-1',
      });
    });
  });

  describe('findByRefreshToken', () => {
    it('looks up the SHA-256 hash of the provided token with SUCCESS status', async () => {
      const service = new SessionService();
      await service.findByRefreshToken('plain-refresh-token');

      expect(hoisted.mockRepo.findOne).toHaveBeenCalledWith({
        where: { refreshToken: expect.any(String), status: TokenStatus.SUCCESS },
        relations: { user: true },
      });

      const [args] = hoisted.mockRepo.findOne.mock.calls[0] as [
        { where: { refreshToken: string } },
      ];
      expect(args.where.refreshToken).toHaveLength(64);
      expect(args.where.refreshToken).not.toBe('plain-refresh-token');
    });
  });
});
