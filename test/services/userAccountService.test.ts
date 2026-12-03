import { beforeEach, describe, expect, it, vi } from 'vitest';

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
  expect(hoisted.mockEndSession).not.toHaveBeenCalled();
  expect(hoisted.mockPurgeAppOauthTokens).not.toHaveBeenCalled();
  expect(hoisted.mockDeleteUserImages).not.toHaveBeenCalled();
}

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
    const order = [
      hoisted.manager.find,
      hoisted.manager.delete,
      hoisted.mockCommit,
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
