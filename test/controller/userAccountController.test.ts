import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const hoisted = vi.hoisted(() => ({
  mockGetAccountAge: vi.fn(),
  mockDeleteAccount: vi.fn(async () => undefined),
}));

vi.mock('../../src/services', () => ({
  MAX_DELETE_REASON_LENGTH: 500,
  UserAccountService: vi.fn().mockImplementation(function () {
    return { getAccountAge: hoisted.mockGetAccountAge, deleteAccount: hoisted.mockDeleteAccount };
  }),
}));

vi.mock('../../src/utils', async () => ({
  ...(await vi.importActual<object>('../../src/utils/errorsUtiles')),
  ...(await vi.importActual<object>('../../src/utils/responseUtiles')),
}));

import { UserAccountController } from '../../src/controller/userAccountController';
import { AuthError } from '../../src/utils/errorsUtiles';

const authUser = { id: 'user-uuid' };

function makeRes() {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  return { res: { status, locals: {} } as unknown as Response, status, json };
}

async function run(body: unknown, user: unknown = authUser) {
  const { res, status, json } = makeRes();
  await new UserAccountController().deleteAccount(
    { body, authUser: user } as unknown as Request,
    res,
  );
  return { status, json };
}

describe('UserAccountController.getAccountAge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the authenticated user’s account age', () => {
    const data = {
      accountAgeDays: 10,
      remainingDay: 20,
      createAt: '2026-01-01 07:00:00',
      canDeleteAt: '2026-01-31 07:00:00',
    };
    hoisted.mockGetAccountAge.mockReturnValueOnce(data);
    const { res, status, json } = makeRes();
    const req = { authUser, query: { userId: 'someone-else' } } as unknown as Request;
    new UserAccountController().getAccountAge(req, res);

    expect(hoisted.mockGetAccountAge).toHaveBeenCalledWith(authUser);
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({
      status: 'success',
      message: 'Account age retrieved successfully',
      code: 'ACCOUNT_AGE_SUCCESS',
      state: 'user_account_age',
      data,
    });
  });

  it('rejects a request without an authenticated user', () => {
    const { res, status } = makeRes();
    new UserAccountController().getAccountAge({} as Request, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(hoisted.mockGetAccountAge).not.toHaveBeenCalled();
  });
});

describe('UserAccountController.deleteAccount', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('deletes the authenticated user with the trimmed reason', async () => {
    const { status, json } = await run({ reason: '  no longer needed  ', userId: 'someone-else' });

    expect(hoisted.mockDeleteAccount).toHaveBeenCalledWith(authUser, 'no longer needed');
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({
      status: 'success',
      message: 'Account deleted successfully',
      code: 'ACCOUNT_DELETE_SUCCESS',
      state: 'user_account_delete',
      data: { deleted: true },
    });
  });

  it('rejects a request with no authenticated user', async () => {
    const { status } = await run({ reason: 'x' }, null);

    expect(status).toHaveBeenCalledWith(401);
    expect(hoisted.mockDeleteAccount).not.toHaveBeenCalled();
  });

  it.each([undefined, {}, { reason: '   ' }, { reason: 42 }])(
    'requires a reason (body %j)',
    async (body) => {
      const { status, json } = await run(body);

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'VALIDATION_ERROR', message: 'reason is required' }),
      );
      expect(hoisted.mockDeleteAccount).not.toHaveBeenCalled();
    },
  );

  it('accepts 500 characters and rejects 501', async () => {
    const accepted = await run({ reason: 'a'.repeat(500) });
    expect(accepted.status).toHaveBeenCalledWith(200);

    const rejected = await run({ reason: 'a'.repeat(501) });
    expect(rejected.status).toHaveBeenCalledWith(400);
    expect(rejected.json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'reason must be 500 characters or fewer' }),
    );
    expect(hoisted.mockDeleteAccount).toHaveBeenCalledTimes(1);
  });

  it('passes a service AuthError through with its status and code', async () => {
    hoisted.mockDeleteAccount.mockRejectedValueOnce(
      new AuthError('ACCOUNT_TOO_NEW', 403, 'too new'),
    );

    const { status, json } = await run({ reason: 'x' });

    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'failure', code: 'ACCOUNT_TOO_NEW' }),
    );
  });

  it('answers 500 without leaking the internal error', async () => {
    hoisted.mockDeleteAccount.mockRejectedValueOnce(new Error('relation does not exist'));

    const { status, json } = await run({ reason: 'x' });

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Internal server error',
      }),
    );
  });
});
