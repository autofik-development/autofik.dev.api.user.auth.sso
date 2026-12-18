import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';

// The Authentik access-token path of requireAuthForVerifyToken against real
// Postgres and Redis, through the billing verify endpoints the gateways call:
// a token Redis holds no binding for takes the legacy fallback, and a token
// whose binding Redis cannot be asked about must not.
//
// One boundary is stood in for on top of setupEnv.ts: Authentik's signing keys
// (JWKS, a network call to Authentik). jose is handed a local HS256 secret, so
// a token signed with it passes the real verifyAuthentikJwt.
const hoisted = vi.hoisted(() => {
  process.env.AUTHENTIK_URL = 'https://authentik.integration.test';
  process.env.AUTHENTIK_APP_SLUG = 'autofik';
  process.env.AUTHENTIK_CLIENT_ID = 'integration-client-id';
  return { JWKS_SECRET: 'integration-jwks-secret' };
});

vi.mock('jose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('jose')>();
  return {
    ...actual,
    createRemoteJWKSet: vi.fn(() => async () => new TextEncoder().encode(hoisted.JWKS_SECRET)),
  };
});

import { req as request, TEST_SERVICE_CODE } from './helpers/request';
import { createApp } from '../../src/app';
import { AppDataSource, getRedisClient } from '../../src/config';
import { User, Device, VerifyToken } from '../../src/entities';
import { LoginType, Role, TokenStatus, UserStatus } from '../../src/enum';
import { markAccessTokenRevoked } from '../../src/utils';

const app = createApp();

const PHONE_DIGITS = '15551234567';

// An Authentik access token for the seeded user, never bound to a session in
// Redis (as when Redis was down at login). jti keeps each one distinct.
function accessToken(expiresInSeconds = 30 * 60): string {
  return jwt.sign(
    { preferred_username: PHONE_DIGITS, jti: crypto.randomUUID() },
    hoisted.JWKS_SECRET,
    {
      algorithm: 'HS256',
      issuer: `${process.env.AUTHENTIK_URL}/application/o/${process.env.AUTHENTIK_APP_SLUG}/`,
      audience: process.env.AUTHENTIK_CLIENT_ID,
      expiresIn: expiresInSeconds,
    },
  );
}

// A user whose own session (this phone) is live and fully verified and, with
// loggedOutDevice, another device logged out since. Logout keeps the row and
// its expiresAt, and it is the row that changed last.
async function seedUser(opts: { loggedOutDevice: boolean }) {
  const userRepo = AppDataSource.getRepository(User);
  const deviceRepo = AppDataSource.getRepository(Device);
  const tokenRepo = AppDataSource.getRepository(VerifyToken);
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

  const user = await userRepo.save(
    userRepo.create({
      phoneNumber: `+${PHONE_DIGITS}`,
      loginType: LoginType.PHONE,
      role: Role.USER,
      userStatus: UserStatus.ACTIVE,
      serviceCode: TEST_SERVICE_CODE,
    }),
  );
  const phone = await deviceRepo.save(
    deviceRepo.create({ userId: user.id, clientDeviceId: 'integration-phone' }),
  );
  const live = await tokenRepo.save(
    tokenRepo.create({
      userId: user.id,
      deviceId: phone.id,
      status: TokenStatus.SUCCESS,
      otpVerify: true,
      profileVerify: true,
      isLogout: false,
      expiresAt,
    }),
  );
  await AppDataSource.query(
    `UPDATE verify_token SET updated_at = now() - interval '1 hour' WHERE id = $1`,
    [live.id],
  );

  if (opts.loggedOutDevice) {
    const oldPhone = await deviceRepo.save(
      deviceRepo.create({ userId: user.id, clientDeviceId: 'integration-old-phone' }),
    );
    const loggedOut = await tokenRepo.save(
      tokenRepo.create({
        userId: user.id,
        deviceId: oldPhone.id,
        status: TokenStatus.UNAUTH,
        otpVerify: true,
        profileVerify: true,
        isLogout: true,
        expiresAt,
      }),
    );
    await AppDataSource.query(`UPDATE verify_token SET updated_at = now() WHERE id = $1`, [
      loggedOut.id,
    ]);
  }

  return { user, phone, live };
}

describe('verify endpoints when the session store misleads or fails (integration)', () => {
  beforeAll(async () => {
    await AppDataSource.initialize();
  });

  afterAll(async () => {
    await AppDataSource.destroy();
  });

  beforeEach(async () => {
    await AppDataSource.query(
      'TRUNCATE TABLE verify_token, devices, users RESTART IDENTITY CASCADE',
    );
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    await getRedisClient().flushdb();
  });

  // Before: the fallback took the user's newest unexpired row - the other
  // device's logged-out session - and the verify endpoint answered 401, which
  // the billing gateway passed on as "sso: unauthenticated".
  it.each([
    ['/api/user/billing/verify-profile', 'VERIFY_PROFILE_LIST_SUCCESS'],
    ['/api/user/billing/verify-token', 'VERIFY_TOKEN_LIST_SUCCESS'],
  ])(
    '%s: the legacy fallback ignores a newer logged-out session on another device',
    async (path, successCode) => {
      const { phone } = await seedUser({ loggedOutDevice: true });

      const res = await request(app).get(path).set('Authorization', `Bearer ${accessToken()}`);

      expect(res.status).toBe(200);
      expect(res.body.code).toBe(successCode);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0]).toMatchObject({ deviceId: phone.id, isLogout: false });
    },
  );

  it('rechecks Redis at JWT expiry even when the five-second cache TTL is still active', async () => {
    await seedUser({ loggedOutDevice: false });
    vi.stubEnv('VERIFY_CACHE_TTL_SECONDS', '5');
    vi.stubEnv('VERIFY_CACHE_ENDPOINTS', 'billing-verify-profile');
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.now();
    const token = accessToken(3);
    const verify = () =>
      request(app).get('/api/user/billing/verify-profile').set('Authorization', `Bearer ${token}`);

    await verify().expect(200);
    // Simulate revocation on another server, without invalidating this server's cache.
    await markAccessTokenRevoked(token);
    vi.setSystemTime(start + 1000);
    await verify().expect(200);

    // JWT verification allows clock drift, but a cached success must end at exp.
    vi.setSystemTime(start + 3000);
    const response = await verify().expect(401);
    expect(response.body.code).toBe('INVALID_TOKEN');
    expect(response.body).not.toHaveProperty('data');
  });

  // Before: Redis failing made the lookup answer "no binding", and the fallback
  // let the revoked token in on the user's live session.
  it('refuses a token whose binding Redis cannot be asked about with 503, and the revoked token with 401 once Redis is back', async () => {
    await seedUser({ loggedOutDevice: false });
    const token = accessToken();
    // Revoked (superseded by a refresh, say) while its session stays live:
    // only Redis knows.
    await markAccessTokenRevoked(token);

    const redis = getRedisClient();
    redis.disconnect();
    try {
      const down = await request(app)
        .get('/api/user/billing/verify-profile')
        .set('Authorization', `Bearer ${token}`);

      expect(down.status).toBe(503);
      expect(down.body.code).toBe('SESSION_STORE_UNAVAILABLE');
    } finally {
      await redis.connect();
    }

    const back = await request(app)
      .get('/api/user/billing/verify-profile')
      .set('Authorization', `Bearer ${token}`);

    expect(back.status).toBe(401);
    expect(back.body.code).toBe('INVALID_TOKEN');
  });
});
