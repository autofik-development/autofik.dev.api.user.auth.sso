import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { req as request } from './helpers/request';

// Real Postgres, no Authentik call: the seeded user has no authentikUserId,
// so updateProfile's `if (user?.authentikUserId)` branch (setProfileVerified/
// assignRoleGroup) never fires — see src/controller/userProfileController.ts.
import { createApp } from '../../src/app';
import { AppDataSource, getRedisClient } from '../../src/config';
import { User, Device, Vehicle, VerifyToken, UserProfile } from '../../src/entities';
import { LoginType, Role, TokenStatus, UserStatus, UserGender } from '../../src/enum';

const app = createApp();

async function createAuthenticatedSession() {
  const userRepo = AppDataSource.getRepository(User);
  const deviceRepo = AppDataSource.getRepository(Device);
  const tokenRepo = AppDataSource.getRepository(VerifyToken);

  const user = await userRepo.save(
    userRepo.create({
      phoneNumber: `+855${Math.floor(1e8 + Math.random() * 8e8)}`,
      loginType: LoginType.PHONE,
      role: Role.USER,
      userStatus: UserStatus.ACTIVE,
      referralCode: `REF${Math.floor(Math.random() * 1e6)}`,
      serviceCode: 'integration-test-service',
    }),
  );
  const device = await deviceRepo.save(
    deviceRepo.create({ userId: user.id, clientDeviceId: 'integration-test-device' }),
  );
  const session = await tokenRepo.save(
    tokenRepo.create({
      userId: user.id,
      deviceId: device.id,
      status: TokenStatus.SUCCESS,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    }),
  );
  return { user, device, session };
}

describe('user profile + info routes (integration)', () => {
  beforeAll(async () => {
    await AppDataSource.initialize();
  });

  afterAll(async () => {
    await AppDataSource.destroy();
  });

  beforeEach(async () => {
    await AppDataSource.query(
      'TRUNCATE TABLE user_profiles, verify_token, devices, users RESTART IDENTITY CASCADE',
    );
  });

  it('GET /verify-profile rejects a user before profile and vehicle completion', async () => {
    const { session } = await createAuthenticatedSession();

    const res = await request(app)
      .get('/api/user/verify-profile')
      .set('Authorization', `Bearer ${session.id}`)
      .set('service-code', 'integration-test-service');

    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({
      message: 'user not complete profile',
      code: 'unauthorized',
    });
  });

  it('PUT /profile writes to Postgres with no Authentik call, then GET /verify-profile reflects it', async () => {
    const { user, session } = await createAuthenticatedSession();

    const putRes = await request(app)
      .put('/api/user/profile')
      .set('Authorization', `Bearer ${session.id}`)
      .send({ username: 'Sokha', gender: UserGender.FEMALE, dob: '1998-04-12' });

    expect(putRes.status).toBe(200);

    const profileRepo = AppDataSource.getRepository(UserProfile);
    const stored = await profileRepo.findOne({ where: { userId: user.id } });
    expect(stored?.username).toBe('Sokha');
    expect(stored?.gender).toBe(UserGender.FEMALE);
    await profileRepo.update(
      { userId: user.id },
      { profileImage: 'https://example.test/profile.png' },
    );
    const vehicleRepo = AppDataSource.getRepository(Vehicle);
    await vehicleRepo.save(vehicleRepo.create({ userId: user.id, carBrand: 'Toyota' }));

    const getRes = await request(app)
      .get('/api/user/verify-profile')
      .set('Authorization', `Bearer ${session.id}`)
      .set('service-code', 'integration-test-service');

    expect(getRes.status).toBe(200);
    expect(getRes.body.data.user.role).toBe(Role.USER);
    expect(getRes.body.data.user.profile).toMatchObject({
      username: 'Sokha',
      gender: UserGender.FEMALE,
      dob: '1998-04-12',
    });
  });

  it('PUT /profile silently drops an invalid gender value instead of writing it', async () => {
    const { user, session } = await createAuthenticatedSession();

    const res = await request(app)
      .put('/api/user/profile')
      .set('Authorization', `Bearer ${session.id}`)
      .send({ username: 'Dara', gender: 'not-a-real-gender' });

    expect(res.status).toBe(200);
    const profileRepo = AppDataSource.getRepository(UserProfile);
    const stored = await profileRepo.findOne({ where: { userId: user.id } });
    expect(stored?.username).toBe('Dara');
    expect(stored?.gender ?? null).toBeNull();
  });

  it('GET /info returns role alongside profile (unlike GET /verify-profile)', async () => {
    const { user, session } = await createAuthenticatedSession();

    const res = await request(app)
      .get('/api/user/info')
      .set('Authorization', `Bearer ${session.id}`);

    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({
      id: user.id,
      role: Role.USER,
      phoneNumber: user.phoneNumber,
    });
  });

  it('GET /info reflects a profile change on the next request', async () => {
    const { user, session } = await createAuthenticatedSession();
    const profiles = AppDataSource.getRepository(UserProfile);
    const { id } = await profiles.save({ userId: user.id, username: 'Dara' });
    const getInfo = () =>
      request(app).get('/api/user/info').set('Authorization', `Bearer ${session.id}`).expect(200);

    expect((await getInfo()).body.data.user.profile.username).toBe('Dara');
    await profiles.update(id, { username: 'Sokha' });
    expect((await getInfo()).body.data.user.profile.username).toBe('Sokha');
  });

  it('GET /verify-profile rechecks the vehicle count after the response expires even with a cached list', async ({
    onTestFinished,
  }) => {
    const { user, session } = await createAuthenticatedSession();
    await AppDataSource.getRepository(UserProfile).save({
      userId: user.id,
      username: 'Sokha',
      profileImage: 'https://example.test/profile.png',
    });
    const vehicles = AppDataSource.getRepository(Vehicle);
    const { id } = await vehicles.save({ userId: user.id, carBrand: 'Toyota' });
    const key = `user:vehicles:v1:${user.id}`;
    onTestFinished(async () => {
      vi.useRealTimers();
      vi.unstubAllEnvs();
      await getRedisClient().del(key);
    });
    const get = (path: string) =>
      request(app).get(`/api/user/${path}`).set('Authorization', `Bearer ${session.id}`);

    await get('vehicles').expect(200);
    vi.stubEnv('VERIFY_CACHE_TTL_SECONDS', '5');
    vi.stubEnv('VERIFY_CACHE_ENDPOINTS', 'verify-profile');
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.now();
    await get('verify-profile').expect(200);
    await vehicles.delete(id);
    vi.setSystemTime(start + 4999);
    await get('verify-profile').expect(200);

    vi.setSystemTime(start + 5000);
    expect(await getRedisClient().hget(key, 'list')).toContain(id);

    const response = await get('verify-profile').expect(401);
    expect(response.body.code).toBe('unauthorized');
  });

  it('rejects profile/info requests with no session', async () => {
    const profileRes = await request(app).get('/api/user/verify-profile');
    const infoRes = await request(app).get('/api/user/info');
    expect(profileRes.status).toBe(401);
    expect(infoRes.status).toBe(401);
  });
});
