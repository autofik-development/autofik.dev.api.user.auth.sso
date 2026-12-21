import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => {
  const mockOn = vi.fn();
  const mockConnect = vi.fn(async () => undefined);
  const mockPing = vi.fn(async () => 'PONG');
  const state = { status: 'wait' };
  const mockRedisCtor = vi.fn(function MockRedis(this: any) {
    this.on = mockOn;
    this.connect = mockConnect;
    this.ping = mockPing;
    Object.defineProperty(this, 'status', {
      get: () => state.status,
      enumerable: true,
    });
  });
  return { mockOn, mockConnect, mockPing, state, mockRedisCtor };
});

vi.mock('ioredis', () => ({
  default: hoisted.mockRedisCtor,
}));

describe('redisConfig', () => {
  const ORIGINAL_ENV = process.env;

  beforeEach(() => {
    vi.resetModules();
    hoisted.mockRedisCtor.mockClear();
    hoisted.mockOn.mockClear();
    hoisted.mockConnect.mockReset();
    hoisted.mockConnect.mockResolvedValue(undefined);
    hoisted.mockPing.mockReset();
    hoisted.mockPing.mockResolvedValue('PONG');
    hoisted.state.status = 'wait';
    process.env = { ...ORIGINAL_ENV };
  });

  afterEach(() => {
    process.env = ORIGINAL_ENV;
  });

  it('throws when REDIS_URL is missing', async () => {
    delete process.env.REDIS_URL;
    const { getRedisClient } = await import('../../src/config/redisConfig');

    expect(() => getRedisClient()).toThrow('Missing required environment variable: REDIS_URL');
    expect(hoisted.mockRedisCtor).not.toHaveBeenCalled();
  });

  it('constructs a Redis client with the configured URL, lazyConnect, and bounded timeouts', async () => {
    process.env.REDIS_URL = 'redis://localhost:6379';
    const {
      getRedisClient,
      REDIS_CONNECT_TIMEOUT_MS,
      REDIS_COMMAND_TIMEOUT_MS,
      REDIS_MAX_RETRIES_PER_REQUEST,
    } = await import('../../src/config/redisConfig');

    const client = getRedisClient();

    expect(hoisted.mockRedisCtor).toHaveBeenCalledTimes(1);
    expect(hoisted.mockRedisCtor).toHaveBeenCalledWith('redis://localhost:6379', {
      lazyConnect: true,
      enableReadyCheck: false,
      connectTimeout: REDIS_CONNECT_TIMEOUT_MS,
      commandTimeout: REDIS_COMMAND_TIMEOUT_MS,
      maxRetriesPerRequest: REDIS_MAX_RETRIES_PER_REQUEST,
    });
    expect(client).toBeDefined();
  });

  it('registers an error listener that logs connection errors', async () => {
    process.env.REDIS_URL = 'redis://localhost:6379';
    const { getRedisClient } = await import('../../src/config/redisConfig');
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    getRedisClient();

    expect(hoisted.mockOn).toHaveBeenCalledWith('error', expect.any(Function));
    const errorHandler = hoisted.mockOn.mock.calls[0][1];
    errorHandler(new Error('connection refused'));
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      '[Redis] Connection error:',
      'connection refused',
    );

    consoleErrorSpy.mockRestore();
  });

  it('returns the same singleton instance on repeated calls without constructing a new client', async () => {
    process.env.REDIS_URL = 'redis://localhost:6379';
    const { getRedisClient } = await import('../../src/config/redisConfig');

    const first = getRedisClient();
    const second = getRedisClient();

    expect(first).toBe(second);
    expect(hoisted.mockRedisCtor).toHaveBeenCalledTimes(1);
  });

  describe('warmRedis', () => {
    it('connects when status is wait and sends a ping', async () => {
      process.env.REDIS_URL = 'redis://localhost:6379';
      hoisted.state.status = 'wait';
      const { warmRedis } = await import('../../src/config/redisConfig');

      await warmRedis();

      expect(hoisted.mockConnect).toHaveBeenCalledTimes(1);
      expect(hoisted.mockPing).toHaveBeenCalledTimes(1);
    });

    it('skips connect when the client is already connecting or ready', async () => {
      process.env.REDIS_URL = 'redis://localhost:6379';
      hoisted.state.status = 'ready';
      const { warmRedis } = await import('../../src/config/redisConfig');

      await warmRedis();

      expect(hoisted.mockConnect).not.toHaveBeenCalled();
      expect(hoisted.mockPing).toHaveBeenCalledTimes(1);
    });

    it('warns without throwing when Redis warm-up fails', async () => {
      process.env.REDIS_URL = 'redis://localhost:6379';
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      hoisted.mockConnect.mockRejectedValue(new Error('redis down'));
      const { warmRedis } = await import('../../src/config/redisConfig');

      await expect(warmRedis()).resolves.toBeUndefined();

      expect(warnSpy).toHaveBeenCalledWith(
        '[warmRedis] could not preconnect to Redis:',
        'redis down',
      );
      warnSpy.mockRestore();
    });
  });
});
