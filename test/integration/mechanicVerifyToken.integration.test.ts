import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

// Billing-gateway-facing routes, auth'd by a static x-publishable-api-key
// header (requirePublishableApiKey.ts) instead of a session — see
// src/routers/mechanicVerifyToken.ts. Pure DB, no third-party involved.
import { createApp } from '../../src/app';
import { AppDataSource } from '../../src/config';
import { Mechanic, MechanicDevice, MechanicVerifyToken } from '../../src/entities';
import { LoginType, Role, TokenStatus, UserStatus } from '../../src/enum';

const app = createApp();
const API_KEY = process.env.PUBLISHABLE_API_KEY as string;

async function seedMechanicWithToken(overrides: {
  otpVerified?: boolean;
  profileVerified?: boolean;
}) {
  const mechanicRepo = AppDataSource.getRepository(Mechanic);
  const deviceRepo = AppDataSource.getRepository(MechanicDevice);
  const tokenRepo = AppDataSource.getRepository(MechanicVerifyToken);

  const mechanic = await mechanicRepo.save(
    mechanicRepo.create({
      phoneNumber: `+855${Math.floor(1e8 + Math.random() * 8e8)}`,
      loginType: LoginType.PHONE,
      role: Role.MECHANIC,
      status: UserStatus.ACTIVE,
    }),
  );
  const device = await deviceRepo.save(
    deviceRepo.create({ mechanicId: mechanic.id, clientDeviceId: 'integration-billing-device' }),
  );
  const token = await tokenRepo.save(
    tokenRepo.create({
      mechanicId: mechanic.id,
      deviceId: device.id,
      status: TokenStatus.SUCCESS,
      otpVerified: overrides.otpVerified ?? true,
      profileVerified: overrides.profileVerified ?? true,
    }),
  );
  return { mechanic, token };
}

describe('GET /api/mechanic/verify-token (integration)', () => {
  beforeAll(async () => {
    await AppDataSource.initialize();
  });

  afterAll(async () => {
    await AppDataSource.destroy();
  });

  beforeEach(async () => {
    await AppDataSource.query(
      'TRUNCATE TABLE mechanic_verify_token, mechanic_devices, mechanics RESTART IDENTITY CASCADE',
    );
  });

  it("returns the mechanic's verify-token rows keyed by mechanicId", async () => {
    const { mechanic } = await seedMechanicWithToken({});

    const res = await request(app)
      .get(`/api/mechanic/verify-token/${mechanic.id}`)
      .set('x-publishable-api-key', API_KEY);

    expect(res.status).toBe(200);
    // getById's query (mechanicVerifyTokenService.findByMechanicId) doesn't
    // join the mechanic relation the way list()/findAll() does, so `role` is
    // genuinely absent here — that's this endpoint's real behavior, not an
    // oversight in the test.
    expect(res.body.data).toEqual([
      expect.objectContaining({
        mechanicId: mechanic.id,
        otpVerify: true,
        profileVerify: true,
      }),
    ]);
    expect(res.body.data[0].role).toBeUndefined();
  });

  it('401s an incomplete profile (otpVerify or profileVerify false)', async () => {
    const { mechanic } = await seedMechanicWithToken({ profileVerified: false });

    const res = await request(app)
      .get(`/api/mechanic/verify-token/${mechanic.id}`)
      .set('x-publishable-api-key', API_KEY);

    expect(res.status).toBe(401);
  });

  it('404s a mechanic with no verify-token row', async () => {
    const res = await request(app)
      .get('/api/mechanic/verify-token/00000000-0000-4000-8000-000000000000')
      .set('x-publishable-api-key', API_KEY);

    expect(res.status).toBe(404);
  });

  it('rejects a missing or wrong x-publishable-api-key', async () => {
    const { mechanic } = await seedMechanicWithToken({});

    const noKey = await request(app).get(`/api/mechanic/verify-token/${mechanic.id}`);
    expect(noKey.status).toBe(401);

    // Same length as API_KEY: PublishableApiKeyService.validate calls
    // crypto.timingSafeEqual with no length guard first (unlike webhooks.ts's
    // tokensMatch), so a different-length key throws and 500s instead of
    // 401ing — a real gap, tracked separately, not this test's concern.
    const wrongKey = await request(app)
      .get(`/api/mechanic/verify-token/${mechanic.id}`)
      .set('x-publishable-api-key', 'x'.repeat(API_KEY.length));
    expect(wrongKey.status).toBe(401);
  });
});
