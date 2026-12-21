import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => {
  const manager = {
    findOne: vi.fn(async (): Promise<any> => ({ username: 'Sok Dara' })),
    find: vi.fn(async (): Promise<any[]> => [
      { refreshToken: 'refresh-1', authentikSessionUuid: 'session-1' },
      { refreshToken: null, authentikSessionUuid: null },
    ]),
    delete: vi.fn(async (): Promise<{ affected: number }> => ({ affected: 1 })),
    insert: vi.fn(async (): Promise<unknown> => ({})),
  };
  const mockCommit = vi.fn();
  return {
    manager,
    mockCommit,
    invalidateVehicles: vi.fn(async () => undefined),
    mockTransaction: vi.fn(async (work: (m: typeof manager) => Promise<unknown>) => {
      const result = await work(manager);
      mockCommit();
      return result;
    }),
    mockEndSession: vi.fn(async () => undefined),
    mockPurgeAppOauthTokens: vi.fn(async () => undefined),
    mockDeleteUserImages: vi.fn(async () => undefined),
  };
});

vi.mock('../../src/services/vehicleCache', () => ({
  invalidateVehicles: hoisted.invalidateVehicles,
}));

vi.mock('../../src/config', () => ({
  AppDataSource: { transaction: hoisted.mockTransaction },
  getMinioClient: () => ({ deleteUserImages: hoisted.mockDeleteUserImages }),
}));

vi.mock('../../src/utils', async () => ({
  ...(await vi.importActual<object>('../../src/utils/errorsUtiles')),
  AuthentikServiceUtiles: vi.fn().mockImplementation(function () {
    return {
      endSession: hoisted.mockEndSession,
      purgeAppOauthTokens: hoisted.mockPurgeAppOauthTokens,
    };
  }),
  formatLocalTimestamp: (date: Date) => date.toISOString(),
}));

import { UserAccountService } from '../../src/services/userAccountService';
import { DeletedUser, User, VerifyToken } from '../../src/entities';

const DAY_MS = 24 * 60 * 60 * 1000;

function makeUser(ageDays = 31): User {
  return {
    id: 'user-uuid',
    userId: '12345678',
    phoneNumber: '+85512345678',
    authentikUserId: '42',
    createdAt: new Date(Date.now() - ageDays * DAY_MS),
  } as User;
}

function expectNoCleanup() {
  expect(hoisted.invalidateVehicles).not.toHaveBeenCalled();
  expect(hoisted.mockEndSession).not.toHaveBeenCalled();
  expect(hoisted.mockPurgeAppOauthTokens).not.toHaveBeenCalled();
  expect(hoisted.mockDeleteUserImages).not.toHaveBeenCalled();
}

describe('UserAccountService.getAccountAge', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-31T00:00:00Z'));
    vi.stubEnv('ACCOUNT_DELETE_MIN_AGE_MINUTES', undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('counts completed days and rounds a partial remaining day up', () => {
    expect(new UserAccountService().getAccountAge(makeUser(29.5))).toEqual({
      accountAgeDays: 29,
      remainingDay: 1,
      createAt: '2026-01-01T12:00:00.000Z',
      canDeleteAt: '2026-01-31T12:00:00.000Z',
    });
  });

  it.each([30, 45])('returns zero remaining days at age %i days', (age) => {
    expect(new UserAccountService().getAccountAge(makeUser(age))).toMatchObject({
      accountAgeDays: age,
      remainingDay: 0,
    });
  });

  it('uses the configured deletion time down to the last millisecond', () => {
    vi.stubEnv('ACCOUNT_DELETE_MIN_AGE_MINUTES', '5');
    const service = new UserAccountService();
    const user = makeUser(0);
    vi.advanceTimersByTime(5 * 60 * 1000 - 1);
    expect(service.getAccountAge(user)).toMatchObject({
      accountAgeDays: 0,
      remainingDay: 1,
      canDeleteAt: '2026-01-31T00:05:00.000Z',
    });
    vi.advanceTimersByTime(1);
    expect(service.getAccountAge(user).remainingDay).toBe(0);
  });
});

describe('UserAccountService.deleteAccount', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('records the reason and deletes the user', async () => {
    const user = makeUser();

    await new UserAccountService().deleteAccount(user, 'moving away');

    expect(hoisted.manager.delete).toHaveBeenCalledWith(User, { id: 'user-uuid' });
    expect(hoisted.manager.insert).toHaveBeenCalledWith(DeletedUser, {
      userUuid: 'user-uuid',
      userId: '12345678',
      phoneNumber: '+85512345678',
      username: 'Sok Dara',
      reason: 'moving away',
      accountCreatedAt: user.createdAt,
    });
  });

  it('removes only the recorded sessions and this app tokens, never by username', async () => {
    await new UserAccountService().deleteAccount(makeUser(), 'reason');

    // Exact arguments: a username here would end the mechanic app's sessions too.
    expect(hoisted.mockEndSession.mock.calls).toStrictEqual([
      [{ refreshToken: 'refresh-1', sessionUuid: 'session-1' }],
      [{ refreshToken: undefined, sessionUuid: undefined }],
    ]);
    expect(hoisted.mockPurgeAppOauthTokens).toHaveBeenCalledWith('42');
    expect(hoisted.mockDeleteUserImages).toHaveBeenCalledWith('user-uuid');
  });

  it('reads the sessions before the delete, and cleans up only after the commit', async () => {
    await new UserAccountService().deleteAccount(makeUser(), 'reason');

    expect(hoisted.manager.find).toHaveBeenCalledWith(VerifyToken, {
      where: { userId: 'user-uuid' },
    });
    expect(hoisted.invalidateVehicles).toHaveBeenCalledWith('user-uuid');
    const order = [
      hoisted.manager.find,
      hoisted.manager.delete,
      hoisted.mockCommit,
      hoisted.invalidateVehicles,
      hoisted.mockEndSession,
      hoisted.mockPurgeAppOauthTokens,
      hoisted.mockDeleteUserImages,
    ].map((fn) => fn.mock.invocationCallOrder[0]);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('skips the token sweep for a user who was never set up in Authentik', async () => {
    const user = makeUser();
    user.authentikUserId = undefined;

    await new UserAccountService().deleteAccount(user, 'reason');

    expect(hoisted.mockPurgeAppOauthTokens).not.toHaveBeenCalled();
    expect(hoisted.mockDeleteUserImages).toHaveBeenCalled();
  });

  it('records no username when the user has no profile', async () => {
    hoisted.manager.findOne.mockResolvedValueOnce(null);

    await new UserAccountService().deleteAccount(makeUser(), 'reason');

    expect(hoisted.manager.insert).toHaveBeenCalledWith(
      DeletedUser,
      expect.objectContaining({ username: undefined }),
    );
  });

  it('refuses an account younger than 30 days and says when it can be deleted', async () => {
    const user = makeUser(29);
    const allowedFrom = new Date(user.createdAt.getTime() + 30 * DAY_MS).toISOString();

    await expect(new UserAccountService().deleteAccount(user, 'reason')).rejects.toMatchObject({
      code: 'ACCOUNT_TOO_NEW',
      statusCode: 403,
      message: `Your account must be at least 30 days old to delete it. You can delete it after ${allowedFrom}.`,
    });

    expect(hoisted.mockTransaction).not.toHaveBeenCalled();
    expectNoCleanup();
  });

  it('allows an account that has just turned 30 days old', async () => {
    await new UserAccountService().deleteAccount(makeUser(30), 'reason');

    expect(hoisted.manager.delete).toHaveBeenCalled();
  });

  describe('ACCOUNT_DELETE_MIN_AGE_MINUTES', () => {
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    function makeUserAgedMinutes(minutes: number): User {
      return { ...makeUser(), createdAt: new Date(Date.now() - minutes * 60 * 1000) } as User;
    }

    it('shortens the minimum age, for testing', async () => {
      vi.stubEnv('ACCOUNT_DELETE_MIN_AGE_MINUTES', ' 5 ');

      await new UserAccountService().deleteAccount(makeUserAgedMinutes(6), 'reason');

      expect(hoisted.manager.delete).toHaveBeenCalled();
    });

    it('allows any account at 0', async () => {
      vi.stubEnv('ACCOUNT_DELETE_MIN_AGE_MINUTES', '0');

      await new UserAccountService().deleteAccount(makeUserAgedMinutes(0), 'reason');

      expect(hoisted.manager.delete).toHaveBeenCalled();
    });

    it('states the shortened age in minutes when refusing', async () => {
      vi.stubEnv('ACCOUNT_DELETE_MIN_AGE_MINUTES', '5');
      const user = makeUserAgedMinutes(4);
      const allowedFrom = new Date(user.createdAt.getTime() + 5 * 60 * 1000).toISOString();

      await expect(new UserAccountService().deleteAccount(user, 'reason')).rejects.toMatchObject({
        code: 'ACCOUNT_TOO_NEW',
        message: `Your account must be at least 5 minutes old to delete it. You can delete it after ${allowedFrom}.`,
      });
    });

    it.each(['', '   ', 'abc', '-1', String(30 * 24 * 60), String(31 * 24 * 60), 'Infinity'])(
      'keeps 30 days for %j',
      async (value) => {
        vi.stubEnv('ACCOUNT_DELETE_MIN_AGE_MINUTES', value);

        await expect(
          new UserAccountService().deleteAccount(makeUser(29), 'reason'),
        ).rejects.toMatchObject({
          code: 'ACCOUNT_TOO_NEW',
          message: expect.stringContaining('at least 30 days old'),
        });
      },
    );
  });

  it('records nothing when the user row was already deleted by a parallel request', async () => {
    hoisted.manager.delete.mockResolvedValueOnce({ affected: 0 });

    await expect(
      new UserAccountService().deleteAccount(makeUser(), 'reason'),
    ).rejects.toMatchObject({ code: 'USER_NOT_FOUND', statusCode: 404 });

    expect(hoisted.manager.insert).not.toHaveBeenCalled();
    expectNoCleanup();
  });

  it('cleans up nothing when the record cannot be written', async () => {
    hoisted.manager.insert.mockRejectedValueOnce(new Error('relation does not exist'));

    await expect(new UserAccountService().deleteAccount(makeUser(), 'reason')).rejects.toThrow(
      'relation does not exist',
    );

    expectNoCleanup();
  });

  it.each([new Error('authentik down'), 'authentik down'])(
    'still succeeds and deletes the images when Authentik cleanup fails with %s',
    async (failure) => {
      hoisted.mockPurgeAppOauthTokens.mockRejectedValueOnce(failure);

      await expect(
        new UserAccountService().deleteAccount(makeUser(), 'reason'),
      ).resolves.toBeUndefined();

      expect(console.error).toHaveBeenCalledWith(
        '[UserAccountService.deleteAccount] userId=user-uuid failed to remove Authentik access:',
        'authentik down',
      );
      expect(hoisted.mockDeleteUserImages).toHaveBeenCalled();
    },
  );

  it.each([new Error('s3 down'), 's3 down'])(
    'still succeeds when deleting the images fails with %s',
    async (failure) => {
      hoisted.mockDeleteUserImages.mockRejectedValueOnce(failure);

      await expect(
        new UserAccountService().deleteAccount(makeUser(), 'reason'),
      ).resolves.toBeUndefined();

      expect(console.error).toHaveBeenCalledWith(
        '[UserAccountService.deleteAccount] userId=user-uuid failed to delete images:',
        's3 down',
      );
    },
  );
});
