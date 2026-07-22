import { beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';

const hoisted = vi.hoisted(() => ({
  mockRedis: {
    set: vi.fn(async () => 'OK'),
    get: vi.fn(async (): Promise<string | null> => null),
  },
}));

vi.mock('../../src/config', () => ({
  getRedisClient: () => hoisted.mockRedis,
  AppDataSource: { getRepository: vi.fn(() => ({})) },
}));

import {
  markAccessTokenRevoked,
  ACCESS_TOKEN_REVOKED,
  formatLocalTimestamp,
} from '../../src/utils/sessionUtiles';

describe('markAccessTokenRevoked — TTL derivation', () => {
  beforeEach(() => vi.clearAllMocks());

  it("derives the Redis TTL from the token's own exp claim (+60s margin)", async () => {
    // 1-hour token, like Authentik currently issues
    const token = jwt.sign({}, 'any-secret', { algorithm: 'HS256', expiresIn: 3600 });

    await markAccessTokenRevoked(token);

    const [, value, mode, ttl] = hoisted.mockRedis.set.mock.calls[0] as unknown[];
    expect(value).toBe(ACCESS_TOKEN_REVOKED);
    expect(mode).toBe('EX');
    // exp - now + 60, allowing for a couple of seconds of test runtime
    expect(ttl as number).toBeGreaterThanOrEqual(3600 + 55);
    expect(ttl as number).toBeLessThanOrEqual(3600 + 65);
  });

  it('falls back to 35 minutes for an undecodable token', async () => {
    await markAccessTokenRevoked('not-a-jwt-at-all');

    const [, , , ttl] = hoisted.mockRedis.set.mock.calls[0] as unknown[];
    expect(ttl).toBe(35 * 60);
  });

  it('falls back to 35 minutes for an already-expired token', async () => {
    const token = jwt.sign(
      { exp: Math.floor(Date.now() / 1000) - 100 },
      'any-secret',
      { algorithm: 'HS256', noTimestamp: true },
    );

    await markAccessTokenRevoked(token);

    const [, , , ttl] = hoisted.mockRedis.set.mock.calls[0] as unknown[];
    expect(ttl).toBe(35 * 60);
  });

  it('honors an explicitly provided TTL', async () => {
    await markAccessTokenRevoked('whatever', 1234);

    const [, , , ttl] = hoisted.mockRedis.set.mock.calls[0] as unknown[];
    expect(ttl).toBe(1234);
  });

  it('never throws when Redis is unavailable (best-effort contract)', async () => {
    hoisted.mockRedis.set.mockRejectedValueOnce(new Error('redis down'));

    await expect(markAccessTokenRevoked('whatever')).resolves.toBeUndefined();
  });
});

describe('formatLocalTimestamp', () => {
  it('renders the documented wire format in UTC+7', () => {
    // 11:00 UTC → 18:00 in UTC+7, no suffix
    expect(formatLocalTimestamp(new Date('2026-01-15T11:00:00.123Z'))).toBe('2026-01-15 18:00:00');
  });
});
