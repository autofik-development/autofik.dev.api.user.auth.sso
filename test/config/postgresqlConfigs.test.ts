import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => {
  const mockQuery = vi.fn(async () => []);
  const mockDataSourceCtor = vi.fn(function MockDataSource(this: any, options: unknown) {
    this.options = options;
    this.query = mockQuery;
  });
  return { mockDataSourceCtor, mockQuery };
});

vi.mock('typeorm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('typeorm')>();
  return { ...actual, DataSource: hoisted.mockDataSourceCtor };
});

vi.mock('dotenv', () => ({
  default: { config: vi.fn() },
}));

describe('postgresqlConfigs', () => {
  const ORIGINAL_ENV = process.env;

  beforeEach(() => {
    vi.resetModules();
    hoisted.mockDataSourceCtor.mockClear();
    hoisted.mockQuery.mockReset();
    hoisted.mockQuery.mockResolvedValue([]);
    process.env = { ...ORIGINAL_ENV };
    delete process.env.DB_HOST;
    delete process.env.DB_PORT;
    delete process.env.DB_NAME;
    delete process.env.DB_USER;
    delete process.env.DB_PASSWORD;
    delete process.env.DB_SSL;
    delete process.env.DB_MAX_CONNECTIONS;
    delete process.env.DB_IDLE_TIMEOUT;
    delete process.env.DB_CONNECTION_TIMEOUT;
    delete process.env.DB_LOGGING;
    delete process.env.DB_POOL_WARM;
    delete process.env.NODE_ENV;
  });

  afterEach(() => {
    process.env = ORIGINAL_ENV;
  });

  describe('getDatabaseConfig', () => {
    it('falls back to defaults when no DB_* env vars are set', async () => {
      const { getDatabaseConfig } = await import('../../src/config/postgresqlConfigs');

      expect(getDatabaseConfig()).toEqual({
        host: 'localhost',
        port: 5432,
        database: 'sso_db',
        username: 'sso_user',
        password: 'sso_password',
        ssl: false,
        maxConnections: 20,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 60000,
      });
    });

    it('uses every DB_* env var when provided', async () => {
      process.env.DB_HOST = 'db.example.com';
      process.env.DB_PORT = '6543';
      process.env.DB_NAME = 'custom_db';
      process.env.DB_USER = 'custom_user';
      process.env.DB_PASSWORD = 'custom_password';
      process.env.DB_SSL = 'true';
      process.env.DB_MAX_CONNECTIONS = '50';
      process.env.DB_IDLE_TIMEOUT = '15000';
      process.env.DB_CONNECTION_TIMEOUT = '45000';
      const { getDatabaseConfig } = await import('../../src/config/postgresqlConfigs');

      expect(getDatabaseConfig()).toEqual({
        host: 'db.example.com',
        port: 6543,
        database: 'custom_db',
        username: 'custom_user',
        password: 'custom_password',
        ssl: true,
        maxConnections: 50,
        idleTimeoutMillis: 15000,
        connectionTimeoutMillis: 45000,
      });
    });

    it('treats any DB_SSL value other than the literal string "true" as false', async () => {
      process.env.DB_SSL = 'yes';
      const { getDatabaseConfig } = await import('../../src/config/postgresqlConfigs');

      expect(getDatabaseConfig().ssl).toBe(false);
    });
  });

  describe('createDataSource', () => {
    it('enables synchronize when NODE_ENV is not production', async () => {
      process.env.NODE_ENV = 'test';
      const { createDataSource } = await import('../../src/config/postgresqlConfigs');

      createDataSource();

      expect(hoisted.mockDataSourceCtor).toHaveBeenCalledWith(
        expect.objectContaining({ synchronize: true }),
      );
    });

    it('disables synchronize when NODE_ENV is production', async () => {
      process.env.NODE_ENV = 'production';
      const { createDataSource } = await import('../../src/config/postgresqlConfigs');

      createDataSource();

      expect(hoisted.mockDataSourceCtor).toHaveBeenCalledWith(
        expect.objectContaining({ synchronize: false }),
      );
    });

    it('enables logging only when DB_LOGGING is the literal string "true"', async () => {
      process.env.DB_LOGGING = 'true';
      const { createDataSource } = await import('../../src/config/postgresqlConfigs');

      createDataSource();

      expect(hoisted.mockDataSourceCtor).toHaveBeenCalledWith(
        expect.objectContaining({ logging: true }),
      );
    });

    it('disables logging when DB_LOGGING is unset', async () => {
      const { createDataSource } = await import('../../src/config/postgresqlConfigs');

      createDataSource();

      expect(hoisted.mockDataSourceCtor).toHaveBeenCalledWith(
        expect.objectContaining({ logging: false }),
      );
    });

    it('wires the pool sizing config into the "extra" options', async () => {
      process.env.DB_MAX_CONNECTIONS = '5';
      process.env.DB_IDLE_TIMEOUT = '1000';
      process.env.DB_CONNECTION_TIMEOUT = '2000';
      const { createDataSource } = await import('../../src/config/postgresqlConfigs');

      createDataSource();

      expect(hoisted.mockDataSourceCtor).toHaveBeenCalledWith(
        expect.objectContaining({
          extra: {
            max: 5,
            idleTimeoutMillis: 1000,
            connectionTimeoutMillis: 2000,
            keepAlive: true,
            keepAliveInitialDelayMillis: 10000,
          },
        }),
      );
    });
  });

  describe('AppDataSource', () => {
    it('is constructed once at module load using the current environment', async () => {
      process.env.DB_NAME = 'module_load_db';
      const { AppDataSource } = await import('../../src/config/postgresqlConfigs');

      expect(AppDataSource).toBeDefined();
      expect(hoisted.mockDataSourceCtor).toHaveBeenCalledWith(
        expect.objectContaining({ database: 'module_load_db' }),
      );
    });
  });

  describe('warmDatabasePool', () => {
    it('issues DB_POOL_WARM (default 5) SELECT 1 queries up to maxConnections', async () => {
      const { warmDatabasePool } = await import('../../src/config/postgresqlConfigs');

      await warmDatabasePool();

      expect(hoisted.mockQuery).toHaveBeenCalledTimes(5);
      expect(hoisted.mockQuery).toHaveBeenCalledWith('SELECT 1');
    });

    it('uses explicit count and clamps to [1, maxConnections]', async () => {
      process.env.DB_MAX_CONNECTIONS = '3';
      const { warmDatabasePool } = await import('../../src/config/postgresqlConfigs');

      await warmDatabasePool(10);
      expect(hoisted.mockQuery).toHaveBeenCalledTimes(3);

      hoisted.mockQuery.mockClear();
      await warmDatabasePool(0);
      expect(hoisted.mockQuery).toHaveBeenCalledTimes(1);
    });

    it('falls back to 1 query when DB_POOL_WARM is not a number', async () => {
      process.env.DB_POOL_WARM = 'invalid';
      const { warmDatabasePool } = await import('../../src/config/postgresqlConfigs');

      await warmDatabasePool();

      expect(hoisted.mockQuery).toHaveBeenCalledTimes(1);
    });

    it('warns without throwing when one or more warm-up queries fail', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      hoisted.mockQuery
        .mockResolvedValueOnce([])
        .mockRejectedValueOnce(new Error('connection refused'))
        .mockResolvedValueOnce([]);
      const { warmDatabasePool } = await import('../../src/config/postgresqlConfigs');

      await expect(warmDatabasePool(3)).resolves.toBeUndefined();

      expect(warnSpy).toHaveBeenCalledWith(
        '[warmDatabasePool] 1/3 warm-up connections failed',
      );
      warnSpy.mockRestore();
    });
  });
});
