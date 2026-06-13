import Redis from 'ioredis';

let client: Redis | null = null;

export function getRedisClient(): Redis {
  if (!client) {
    const url = process.env.REDIS_URL;
    if (!url) throw new Error('Missing required environment variable: REDIS_URL');
    client = new Redis(url, { lazyConnect: true });
  }
  return client;
}
