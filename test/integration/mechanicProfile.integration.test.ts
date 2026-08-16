import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

// Pure DB/Redis mechanic routes — mirrors userProfile.integration.test.ts.
// mechanicMiddleware.requireAuthForSetup accepts a MechanicVerifyToken row's
// id as a bearer, same UUID-session pattern as the user side.
import { createApp } from '../../src/app';
import { AppDataSource } from '../../src/config';
import {
  Mechanic,
  MechanicDevice,
  MechanicVerifyToken,
  MechanicProfile,
  MechanicSkillService,
} from '../../src/entities';
import { LoginType, Role, TokenStatus, UserStatus } from '../../src/enum';

const app = createApp();

async function createAuthenticatedMechanicSession() {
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
    deviceRepo.create({ mechanicId: mechanic.id, clientDeviceId: 'integration-mechanic-device' }),
  );
  const session = await tokenRepo.save(
    tokenRepo.create({
      mechanicId: mechanic.id,
      deviceId: device.id,
      status: TokenStatus.SUCCESS,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    }),
  );
  return { mechanic, device, session };
}

describe('mechanic profile/info/skill-service routes (integration)', () => {
  beforeAll(async () => {
    await AppDataSource.initialize();
  });

  afterAll(async () => {
    await AppDataSource.destroy();
  });

  beforeEach(async () => {
    await AppDataSource.query(
      'TRUNCATE TABLE mechanic_profiles, mechanic_skill_services, mechanic_verify_token, mechanic_devices, mechanics RESTART IDENTITY CASCADE',
    );
  });

  it('GET /profile then PUT /profile writes to Postgres with no Authentik call', async () => {
    const { mechanic, session } = await createAuthenticatedMechanicSession();

    const before = await request(app)
      .get('/api/mechanic/profile')
      .set('Authorization', `Bearer ${session.id}`);
    expect(before.status).toBe(200);
    expect(before.body.data.mechanic).toMatchObject({
      id: mechanic.id,
      phoneNumber: mechanic.phoneNumber,
      role: Role.MECHANIC,
    });

    const putRes = await request(app)
      .put('/api/mechanic/profile')
      .set('Authorization', `Bearer ${session.id}`)
      .send({ fullName: 'Chan Dara', email: 'chan.dara@example.test' });
    expect(putRes.status).toBe(200);

    const stored = await AppDataSource.getRepository(MechanicProfile).findOne({
      where: { mechanicId: mechanic.id },
    });
    expect(stored?.fullName).toBe('Chan Dara');
    expect(stored?.email).toBe('chan.dara@example.test');
  });

  it('GET /info aggregates profile + skill-service + verify-document', async () => {
    const { session } = await createAuthenticatedMechanicSession();

    const res = await request(app)
      .get('/api/mechanic/info')
      .set('Authorization', `Bearer ${session.id}`);

    expect(res.status).toBe(200);
    expect(res.body.data.mechanic.profile).toBeNull();
    expect(res.body.data.mechanic.skillService).toBeNull();
  });

  it('PUT /skill-service inserts a row when none exists (skill_tag is NOT NULL)', async () => {
    const { mechanic, session } = await createAuthenticatedMechanicSession();

    const res = await request(app)
      .put('/api/mechanic/skill-service')
      .set('Authorization', `Bearer ${session.id}`)
      .send({ skill_tag: ['engine', 'brakes'], service_radius_km: 15 });

    expect(res.status).toBe(200);
    const stored = await AppDataSource.getRepository(MechanicSkillService).findOne({
      where: { mechanicId: mechanic.id },
    });
    expect(stored?.skillTag).toEqual(['engine', 'brakes']);
    expect(stored?.serviceRadiusKm).toBe(15);
  });

  it('rejects mechanic routes with no session', async () => {
    const res = await request(app).get('/api/mechanic/profile');
    expect(res.status).toBe(401);
  });
});
