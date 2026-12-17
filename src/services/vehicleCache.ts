import { randomUUID } from 'node:crypto';
import { getRedisClient } from '../config';
import type { Vehicle } from '../entities';

const TTL_SECONDS = 60;
const REDIS_TIMEOUT_MS = 100;

function cacheKey(userId: string) {
  return `user:vehicles:v1:${userId}`;
}

// A slow or unavailable cache must not block reads or turn a committed write into a 500.
async function tryRedis<T>(operation: () => Promise<T>): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      operation(),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), REDIS_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

// One hash per owner lets a single invalidation clear the list and every detail.
// Check the revision atomically so a read started before an edit cannot refill stale data.
const STORE_IF_CURRENT = `
  if (redis.call('HGET', KEYS[1], 'revision') or '') ~= ARGV[1] then return 0 end
  redis.call('HSET', KEYS[1], ARGV[2], ARGV[3])
  if redis.call('TTL', KEYS[1]) < 0 then redis.call('EXPIRE', KEYS[1], ARGV[4]) end
  return 1
`;

export async function invalidateVehicles(userId: string): Promise<void> {
  const key = cacheKey(userId);
  await tryRedis(() =>
    getRedisClient()
      .multi()
      .del(key)
      .hset(key, 'revision', randomUUID())
      .expire(key, TTL_SECONDS)
      .exec(),
  );
}

function parseVehicle(value: Vehicle, userId: string): Vehicle {
  if (
    value.userId !== userId ||
    typeof value.id !== 'string' ||
    typeof value.isActive !== 'boolean'
  ) {
    throw new Error('Invalid vehicle');
  }
  value.createdAt = new Date(value.createdAt);
  value.updatedAt = new Date(value.updatedAt);
  if (isNaN(value.createdAt.getTime()) || isNaN(value.updatedAt.getTime())) {
    throw new Error('Invalid vehicle dates');
  }
  return value;
}

export async function withVehicleCache<T extends Vehicle | Vehicle[]>(
  userId: string,
  vehicleId: string | undefined,
  load: () => Promise<T>,
): Promise<T> {
  const key = cacheKey(userId);
  const field = vehicleId === undefined ? 'list' : `id:${vehicleId.toLowerCase()}`;
  const cached = await tryRedis(() => getRedisClient().hmget(key, 'revision', field));
  if (!cached) return load();

  const [revision, raw] = cached;
  if (raw) {
    try {
      const value = JSON.parse(raw);
      if (vehicleId === undefined && Array.isArray(value)) {
        return value.map((item) => parseVehicle(item, userId)) as T;
      }
      if (vehicleId !== undefined && value.id === vehicleId.toLowerCase()) {
        return parseVehicle(value, userId) as T;
      }
    } catch {
      // Replace malformed or mismatched cache entries with an authorized database read.
    }
  }

  const result = await load();
  await tryRedis(() =>
    getRedisClient().eval(
      STORE_IF_CURRENT,
      1,
      key,
      revision ?? '',
      field,
      JSON.stringify(result),
      TTL_SECONDS,
    ),
  );
  return result;
}
