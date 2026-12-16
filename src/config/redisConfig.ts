import Redis from 'ioredis';

let client: Redis | null = null;

export function getRedisClient(): Redis {
  if (!client) {
    const url = process.env.REDIS_URL;
    if (!url) throw new Error('Missing required environment variable: REDIS_URL');
    client = new Redis(url, {
      lazyConnect: true,
      enableReadyCheck: false,
    });

    client.on('error', (err) => {
      console.error('[Redis] Connection error:', err.message);
    });
  }
  return client;
}

// Opens the connection and round-trips a PING at boot. The client is created
// with lazyConnect, so without this the first real command pays the TCP/AUTH
// handshake — which can exceed the 300ms budget in sessionUtiles' withTimeout
// and silently push that request onto the legacy session fallback.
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
