import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => {
  const manager = {
    findOne: vi.fn(async (): Promise<any> => ({ username: 'Sok Dara' })),
    delete: vi.fn(async (): Promise<{ affected: number }> => ({ affected: 1 })),
    insert: vi.fn(async (): Promise<unknown> => ({})),
  };
  return {
    manager,
    mockTransaction: vi.fn(async (work: (m: typeof manager) => Promise<void>) => work(manager)),
    mockDeleteIdentity: vi.fn(async () => undefined),
    mockDeleteUserImages: vi.fn(async () => undefined),
    mockSuppressBackchannelLogout: vi.fn(async () => undefined),
  };
});

vi.mock('../../src/config', () => ({
  AppDataSource: { transaction: hoisted.mockTransaction },
  getMinioClient: () => ({ deleteUserImages: hoisted.mockDeleteUserImages }),
}));

vi.mock('../../src/utils', async () => ({
  ...(await vi.importActual<object>('../../src/utils/errorsUtiles')),
  AuthentikServiceUtiles: vi.fn().mockImplementation(function () {
    return { deleteUser: hoisted.mockDeleteIdentity };
  }),
  formatLocalTimestamp: (date: Date) => date.toISOString(),
  suppressBackchannelLogout: hoisted.mockSuppressBackchannelLogout,
}));

import { UserAccountService } from '../../src/services/userAccountService';
import { DeletedUser, User } from '../../src/entities';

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

describe('UserAccountService.deleteAccount', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('records the reason, deletes the user, then removes the identity and the images', async () => {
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
    expect(hoisted.mockSuppressBackchannelLogout).toHaveBeenCalledWith('user-uuid');
    expect(hoisted.mockDeleteIdentity).toHaveBeenCalledWith('+85512345678', '42');
    expect(hoisted.mockDeleteUserImages).toHaveBeenCalledWith('user-uuid');
    // Identity goes after the database writes, images after the identity.
    expect(hoisted.manager.insert.mock.invocationCallOrder[0]).toBeLessThan(
      hoisted.mockDeleteIdentity.mock.invocationCallOrder[0],
    );
    expect(hoisted.mockDeleteIdentity.mock.invocationCallOrder[0]).toBeLessThan(
      hoisted.mockDeleteUserImages.mock.invocationCallOrder[0],
    );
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
    expect(hoisted.mockSuppressBackchannelLogout).not.toHaveBeenCalled();
    expect(hoisted.mockDeleteIdentity).not.toHaveBeenCalled();
  });

  it('allows an account that has just turned 30 days old', async () => {
    await new UserAccountService().deleteAccount(makeUser(30), 'reason');

    expect(hoisted.mockDeleteIdentity).toHaveBeenCalled();
  });

  it('records nothing when the user row was already deleted by a parallel request', async () => {
    hoisted.manager.delete.mockResolvedValueOnce({ affected: 0 });

    await expect(
      new UserAccountService().deleteAccount(makeUser(), 'reason'),
    ).rejects.toMatchObject({ code: 'USER_NOT_FOUND', statusCode: 404 });

    expect(hoisted.manager.insert).not.toHaveBeenCalled();
    expect(hoisted.mockDeleteIdentity).not.toHaveBeenCalled();
  });

  it('never calls Authentik when the record cannot be written', async () => {
    hoisted.manager.insert.mockRejectedValueOnce(new Error('relation does not exist'));

    await expect(new UserAccountService().deleteAccount(makeUser(), 'reason')).rejects.toThrow(
      'relation does not exist',
    );

    expect(hoisted.mockDeleteIdentity).not.toHaveBeenCalled();
    expect(hoisted.mockDeleteUserImages).not.toHaveBeenCalled();
  });

  it.each([new Error('forbidden'), 'forbidden'])(
    'fails the transaction and keeps the images when Authentik fails with %s',
    async (failure) => {
      hoisted.mockDeleteIdentity.mockRejectedValueOnce(failure);

      await expect(
        new UserAccountService().deleteAccount(makeUser(), 'reason'),
      ).rejects.toMatchObject({ code: 'AUTHENTIK_ERROR', statusCode: 503 });

      expect(hoisted.mockDeleteUserImages).not.toHaveBeenCalled();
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
