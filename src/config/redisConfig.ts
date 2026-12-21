import Redis from 'ioredis';

export const REDIS_CONNECT_TIMEOUT_MS = 3_000;
export const REDIS_COMMAND_TIMEOUT_MS = 2_000;
export const REDIS_MAX_RETRIES_PER_REQUEST = 2;

let client: Redis | null = null;

export function getRedisClient(): Redis {
  if (!client) {
    const url = process.env.REDIS_URL;
    if (!url) throw new Error('Missing required environment variable: REDIS_URL');
    client = new Redis(url, {
      lazyConnect: true,
      enableReadyCheck: false,
      connectTimeout: REDIS_CONNECT_TIMEOUT_MS,
      commandTimeout: REDIS_COMMAND_TIMEOUT_MS,
      maxRetriesPerRequest: REDIS_MAX_RETRIES_PER_REQUEST,
    });

    client.on('error', (err) => {
      console.error('[Redis] Connection error:', err.message);
    });
  }
  return client;
}

// Opens the connection and round-trips a PING at boot. The client is created
// with lazyConnect, so without this the first real command pays the TCP/AUTH
// handshake — which can exceed the budget of sessionUtiles' token-binding
// lookup and fail that request with a 503.
// Never throws: if Redis is down at boot, it connects on first use as before.
export async function warmRedis(): Promise<void> {
  try {
    const redis = getRedisClient();
    if (redis.status === 'wait') {
      await redis.connect();
    }
    await redis.ping();
  } catch (err) {
    console.warn(
      '[warmRedis] could not preconnect to Redis:',
      err instanceof Error ? err.message : err,
    );
  }
}
