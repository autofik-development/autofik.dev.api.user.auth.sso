import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { req as request } from './helpers/request';

// Account deletion against real Postgres + Redis, for what a mocked
// AppDataSource cannot show: the cascade really removes the user's rows, the
// record survives it, and a database failure rolls everything back.
// Authentik and object storage are the mocked boundaries.
import { createApp } from '../../src/app';
import { AppDataSource, getRedisClient } from '../../src/config';
import {
  DeletedUser,
  Device,
  User,
  UserProfile,
  Vehicle,
  VerifyProfile,
  VerifyToken,
} from '../../src/entities';
import { LoginType, Role, TokenStatus, UserStatus } from '../../src/enum';
import { authentikMocks, resetAuthentikMocks } from './mocks/authentikServiceUtiles';
import { minioMocks } from './mocks/minio';

const app = createApp();
const PHONE = '+85512345678';

async function seedAccount(ageDays: number) {
  const user = await AppDataSource.getRepository(User).save({
    userId: '12345678',
    phoneNumber: PHONE,
    loginType: LoginType.PHONE,
    role: Role.USER,
    userStatus: UserStatus.ACTIVE,
    authentikUserId: 'ak-delete-1',
  });
  await AppDataSource.query(
    'UPDATE users SET created_at = NOW() - make_interval(days => $2) WHERE id = $1',
    [user.id, ageDays],
  );
  const profile = await AppDataSource.getRepository(UserProfile).save({
    userId: user.id,
    username: 'Sok Dara',
    user,
  });
  await AppDataSource.getRepository(VerifyProfile).save({
    userId: user.id,
    userProfileId: profile.id,
    verified: true,
  });
  await AppDataSource.getRepository(Vehicle).save({ userId: user.id, carBrand: 'Toyota' });
  const device = await AppDataSource.getRepository(Device).save({
    userId: user.id,
    clientDeviceId: 'integration-delete-device',
  });
  const session = await AppDataSource.getRepository(VerifyToken).save({
    userId: user.id,
    deviceId: device.id,
    status: TokenStatus.SUCCESS,
    otpVerify: true,
    profileVerify: true,
    refreshToken: 'seed-oauth-refresh-token',
    authentikSessionUuid: 'seed-authentik-session-uuid',
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
  });
  return { user, session };
}

async function ownedRowCounts(userId: string) {
  const owned = [UserProfile, VerifyProfile, Vehicle, Device, VerifyToken];
  return {
    users: await AppDataSource.getRepository(User).countBy({ id: userId }),
    owned: await Promise.all(
      owned.map((entity) => AppDataSource.getRepository(entity).countBy({ userId })),
    ),
  };
}

const records = () => AppDataSource.getRepository(DeletedUser).find();

function expectAuthentikUntouched() {
  expect(authentikMocks.endSession).not.toHaveBeenCalled();
  expect(authentikMocks.purgeAppOauthTokens).not.toHaveBeenCalled();
}

function deleteAccount(sessionId: string, body: object = { reason: 'Moving abroad' }) {
  return request(app)
    .post('/api/user/account/delete')
    .set('Authorization', `Bearer ${sessionId}`)
    .send(body);
}

describe('account deletion (integration)', () => {
  beforeAll(async () => {
    await AppDataSource.initialize();
  });

  afterAll(async () => {
    await AppDataSource.destroy();
  });

  beforeEach(async () => {
    await AppDataSource.query(
      'TRUNCATE TABLE deleted_users, verify_token, devices, users RESTART IDENTITY CASCADE',
    );
    resetAuthentikMocks();
    minioMocks.deleteUserImages.mockClear();
  });

  afterEach(async () => {
    await getRedisClient().flushdb();
  });

  it('deletes the account from this app and keeps only the record with the reason', async () => {
    const { user, session } = await seedAccount(31);
    const cacheKey = `user:vehicles:v1:${user.id}`;
    await request(app)
      .get('/api/user/vehicles')
      .set('Authorization', `Bearer ${session.id}`)
      .expect(200);
    expect(await getRedisClient().hget(cacheKey, 'list')).toBeTruthy();

    const res = await deleteAccount(session.id);

    expect(res.status).toBe(200);
    expect(await getRedisClient().hget(cacheKey, 'list')).toBeNull();
    expect(res.body).toMatchObject({ code: 'ACCOUNT_DELETE_SUCCESS', data: { deleted: true } });
    expect(await ownedRowCounts(user.id)).toEqual({ users: 0, owned: [0, 0, 0, 0, 0] });
    expect(await records()).toEqual([
      expect.objectContaining({
        userUuid: user.id,
        userId: '12345678',
        phoneNumber: PHONE,
        username: 'Sok Dara',
        reason: 'Moving abroad',
        accountCreatedAt: expect.any(Date),
        deletedAt: expect.any(Date),
      }),
    ]);
    // Only this app's recorded session and tokens: no username, no user-wide sweep.
    expect(authentikMocks.endSession.mock.calls).toStrictEqual([
      [{ refreshToken: 'seed-oauth-refresh-token', sessionUuid: 'seed-authentik-session-uuid' }],
    ]);
    expect(authentikMocks.purgeAppOauthTokens).toHaveBeenCalledWith('ak-delete-1');
    expect(authentikMocks.purgeUserOauthTokens).not.toHaveBeenCalled();
    expect(authentikMocks.terminateUserSessions).not.toHaveBeenCalled();
    expect(minioMocks.deleteUserImages).toHaveBeenCalledWith(user.id);

    // The session went with the account.
    expect((await deleteAccount(session.id)).status).toBe(401);
  });

  it('refuses an account younger than 30 days and changes nothing', async () => {
    const { user, session } = await seedAccount(29);

    const res = await deleteAccount(session.id);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ACCOUNT_TOO_NEW');
    expect(await ownedRowCounts(user.id)).toEqual({ users: 1, owned: [1, 1, 1, 1, 1] });
    expect(await records()).toEqual([]);
    expectAuthentikUntouched();
  });

  it('still deletes the account when the Authentik cleanup fails', async () => {
    const { user, session } = await seedAccount(31);
    authentikMocks.purgeAppOauthTokens.mockRejectedValueOnce(new Error('authentik down'));

    const res = await deleteAccount(session.id);

    expect(res.status).toBe(200);
    expect(await ownedRowCounts(user.id)).toEqual({ users: 0, owned: [0, 0, 0, 0, 0] });
    expect(await records()).toHaveLength(1);
    expect(minioMocks.deleteUserImages).toHaveBeenCalledWith(user.id);
  });

  it('changes nothing anywhere when the record table is missing', async () => {
    const { user, session } = await seedAccount(31);
    await AppDataSource.query('ALTER TABLE deleted_users RENAME TO deleted_users_missing');
    try {
      const res = await deleteAccount(session.id);

      expect(res.status).toBe(500);
      expectAuthentikUntouched();
      expect(minioMocks.deleteUserImages).not.toHaveBeenCalled();
      expect(await ownedRowCounts(user.id)).toEqual({ users: 1, owned: [1, 1, 1, 1, 1] });
    } finally {
      await AppDataSource.query('ALTER TABLE deleted_users_missing RENAME TO deleted_users');
    }
  });

  it('records one deletion when two requests overlap', async () => {
    const { session } = await seedAccount(31);
    // Lock the record table for a moment, so both requests are past login and
    // inside their transactions before either of them can commit.
    const blocker = AppDataSource.createQueryRunner();
    await blocker.startTransaction();
    await blocker.query('LOCK TABLE deleted_users IN EXCLUSIVE MODE');
    const pending = Promise.all([deleteAccount(session.id), deleteAccount(session.id)]);
    try {
      await new Promise((resolve) => setTimeout(resolve, 500));
    } finally {
      await blocker.commitTransaction();
      await blocker.release();
    }

    const responses = await pending;

    expect(responses.map((res) => res.status).sort()).toEqual([200, 404]);
    expect(await records()).toHaveLength(1);
  });

  it('rejects a logged-out session', async () => {
    const { user, session } = await seedAccount(31);
    await request(app)
      .post('/api/user/logout')
      .set('Authorization', `Bearer ${session.id}`)
      .send({});

    const res = await deleteAccount(session.id);

    expect(res.status).toBe(401);
    expect((await ownedRowCounts(user.id)).users).toBe(1);
  });
});
