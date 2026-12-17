import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { req as request } from './helpers/request';

// Full-stack integration test: real Express app (routers + middleware +
// controllers + services + repositories) against a real Postgres, no mocks.
// Requires docker/docker-compose.test.yaml (or the CI services block) to be
// running — see test/integration/README.md.
import { createApp } from '../../src/app';
import { AppDataSource, getRedisClient } from '../../src/config';
import { UserVehicleRepository } from '../../src/repositories/userVehicleRepository';
import { UserVehicleService } from '../../src/services/userVehicleService';
import { withVehicleCache } from '../../src/services/vehicleCache';
import { User, Device, Vehicle, VerifyToken } from '../../src/entities';
import { LoginType, Role, TokenStatus, UserStatus } from '../../src/enum';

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

describe('GET/POST /api/user/vehicles (integration)', () => {
  beforeAll(async () => {
    await AppDataSource.initialize();
  });

  afterAll(async () => {
    await AppDataSource.destroy();
  });

  beforeEach(async () => {
    // Tables are truncated (not dropped) between tests so schema sync from
    // `AppDataSource.initialize()` only ever has to run once per file.
    await AppDataSource.query(
      'TRUNCATE TABLE vehicles, verify_token, devices, users RESTART IDENTITY CASCADE',
    );
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await getRedisClient().flushdb();
  });

  it('reuses cached list and detail reads only for the authenticated owner', async () => {
    const owner = await createAuthenticatedSession();
    const other = await createAuthenticatedSession();
    const { id } = await AppDataSource.getRepository(Vehicle).save({
      userId: owner.user.id,
      carBrand: 'Toyota',
      isActive: false,
    });
    const list = vi.spyOn(UserVehicleRepository.prototype, 'findByUserId');
    const detail = vi.spyOn(UserVehicleRepository.prototype, 'findById');
    const get = (sessionId: string, suffix = '') =>
      request(app).get(`/api/user/vehicles${suffix}`).set('Authorization', `Bearer ${sessionId}`);

    const firstList = await get(owner.session.id);
    const firstDetail = await get(owner.session.id, `/${id}`);
    expect(firstList.status).toBe(200);
    expect(firstDetail.status).toBe(200);
    expect(firstDetail.body.data.vehicle).toMatchObject({ id, isActive: false });
    expect((await get(owner.session.id)).body).toEqual(firstList.body);
    expect((await get(owner.session.id, `/${id}`)).body).toEqual(firstDetail.body);
    expect(list).toHaveBeenCalledTimes(1);
    expect(detail).toHaveBeenCalledTimes(1);

    const ttl = await getRedisClient().ttl(`user:vehicles:v1:${owner.user.id}`);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60);
    expect((await get(other.session.id)).body.data.vehicles).toEqual([]);
    expect((await get(other.session.id, `/${id}`)).status).toBe(403);
  });

  it('reloads the list and detail from Postgres after the owner cache expires', async () => {
    const { user, session } = await createAuthenticatedSession();
    const repo = AppDataSource.getRepository(Vehicle);
    const { id } = await repo.save({ userId: user.id, carBrand: 'Toyota' });
    const key = `user:vehicles:v1:${user.id}`;
    const redis = getRedisClient();
    const get = (suffix = '') =>
      request(app)
        .get(`/api/user/vehicles${suffix}`)
        .set('Authorization', `Bearer ${session.id}`)
        .expect(200);

    expect((await get()).body.data.vehicles[0].carBrand).toBe('Toyota');
    expect((await get(`/${id}`)).body.data.vehicle.carBrand).toBe('Toyota');

    // Bypass service invalidation and force Redis expiry without waiting a minute.
    await repo.update(id, { carBrand: 'Honda' });
    expect((await get()).body.data.vehicles[0].carBrand).toBe('Toyota');
    expect((await get(`/${id}`)).body.data.vehicle.carBrand).toBe('Toyota');
    expect(await redis.expire(key, 0)).toBe(1);

    expect((await get()).body.data.vehicles[0].carBrand).toBe('Honda');
    expect((await get(`/${id}`)).body.data.vehicle.carBrand).toBe('Honda');
    expect(await redis.ttl(key)).toBeGreaterThan(0);
  });

  it('checks session expiry before serving either cached vehicle route', async () => {
    const { user, session } = await createAuthenticatedSession();
    const { id } = await AppDataSource.getRepository(Vehicle).save({ userId: user.id });
    const get = (suffix = '') =>
      request(app).get(`/api/user/vehicles${suffix}`).set('Authorization', `Bearer ${session.id}`);

    await get().expect(200);
    await get(`/${id}`).expect(200);
    await AppDataSource.getRepository(VerifyToken).update(session.id, {
      expiresAt: new Date(Date.now() - 1000),
    });

    await get().expect(401);
    await get(`/${id}`).expect(401);
  });

  it('refreshes cached reads after create, update and delete', async () => {
    const { session } = await createAuthenticatedSession();
    const auth = `Bearer ${session.id}`;
    const url = '/api/user/vehicles';
    const list = async () =>
      (await request(app).get(url).set('Authorization', auth)).body.data.vehicles;

    expect(await list()).toEqual([]);
    const created = await request(app)
      .post(url)
      .set('Authorization', auth)
      .send({ carBrand: 'Toyota' });
    expect(created.status).toBe(201);
    const detailUrl = `${url}/${created.body.data.vehicle.id}`;
    const get = () => request(app).get(detailUrl).set('Authorization', auth);
    expect(await list()).toEqual([created.body.data.vehicle]);
    expect((await get()).body.data.vehicle).toEqual(created.body.data.vehicle);

    const updated = await request(app)
      .patch(detailUrl)
      .set('Authorization', auth)
      .send({ carBrand: 'Honda' });
    expect(updated.status).toBe(200);
    expect((await list())[0].carBrand).toBe('Honda');
    expect((await get()).body.data.vehicle.carBrand).toBe('Honda');

    expect((await request(app).delete(detailUrl).set('Authorization', auth)).status).toBe(204);
    expect(await list()).toEqual([]);
    expect((await get()).status).toBe(404);
  });

  it('does not repopulate the cache with a read that started before deletion', async () => {
    const { user } = await createAuthenticatedSession();
    const repo = AppDataSource.getRepository(Vehicle);
    const { id } = await repo.save({ userId: user.id, carBrand: 'Toyota' });
    const service = new UserVehicleService();
    await withVehicleCache(user.id, id, async () => {
      const snapshot = await repo.findOneByOrFail({ id });
      await service.deleteVehicle(id, user.id);
      return snapshot;
    });
    await expect(service.getVehicle(id, user.id)).rejects.toMatchObject({
      code: 'VEHICLE_NOT_FOUND',
    });
  });

  it('rejects requests with no bearer token', async () => {
    const res = await request(app).get('/api/user/vehicles');
    expect(res.status).toBe(401);
  });

  it('creates a vehicle row in Postgres and returns it from the real DB', async () => {
    const { session } = await createAuthenticatedSession();

    const createRes = await request(app)
      .post('/api/user/vehicles')
      .set('Authorization', `Bearer ${session.id}`)
      .send({ carBrand: 'Toyota', carModel: 'Camry', licensePlate: '2A-1234' });

    expect(createRes.status).toBe(201);
    expect(createRes.body.data.vehicle.carBrand).toBe('Toyota');
    // isActive defaults to true (DB column default) when not provided.
    expect(createRes.body.data.vehicle.isActive).toBe(true);

    const vehicleRepo = AppDataSource.getRepository(Vehicle);
    const stored = await vehicleRepo.findOne({ where: { userId: session.userId } });
    expect(stored?.carModel).toBe('Camry');
    expect(stored?.isActive).toBe(true);

    const listRes = await request(app)
      .get('/api/user/vehicles')
      .set('Authorization', `Bearer ${session.id}`);

    expect(listRes.status).toBe(200);
    expect(listRes.body.data.vehicles).toHaveLength(1);
    expect(listRes.body.data.vehicles[0].licensePlate).toBe('2A-1234');
  });

  it('toggles isActive through PATCH without touching other fields', async () => {
    const { session } = await createAuthenticatedSession();

    const createRes = await request(app)
      .post('/api/user/vehicles')
      .set('Authorization', `Bearer ${session.id}`)
      .send({ carBrand: 'Honda', carModel: 'Civic' });
    const vehicleId = createRes.body.data.vehicle.id;

    const patchRes = await request(app)
      .patch(`/api/user/vehicles/${vehicleId}`)
      .set('Authorization', `Bearer ${session.id}`)
      .send({ isActive: false });

    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.vehicle.isActive).toBe(false);
    expect(patchRes.body.data.vehicle.carBrand).toBe('Honda');
  });

  it('rejects an expired session token', async () => {
    const { session } = await createAuthenticatedSession();
    const tokenRepo = AppDataSource.getRepository(VerifyToken);
    await tokenRepo.update(session.id, { expiresAt: new Date(Date.now() - 1000) });

    const res = await request(app)
      .get('/api/user/vehicles')
      .set('Authorization', `Bearer ${session.id}`);

    expect(res.status).toBe(401);
  });
});
