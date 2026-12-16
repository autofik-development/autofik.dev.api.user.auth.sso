import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const hoisted = vi.hoisted(() => ({
  mockFindByUserId: vi.fn(async (): Promise<unknown[]> => []),
  mockToResponseList: vi.fn((tokens: unknown[]) => tokens),
  mockToBillingResponseList: vi.fn((tokens: unknown[]) => tokens),
  mockToBillingVerifyProfileResponseList: vi.fn((tokens: unknown[]) => tokens),
  mockFindById: vi.fn(async (): Promise<unknown> => null),
  mockSetEndUserAttributes: vi.fn(),
}));

vi.mock('../../src/services/userVerifyTokenService', () => ({
  UserVerifyTokenService: vi.fn().mockImplementation(function () {
    return {
      findByUserId: hoisted.mockFindByUserId,
      toResponseList: hoisted.mockToResponseList,
      toBillingResponseList: hoisted.mockToBillingResponseList,
      toBillingVerifyProfileResponseList: hoisted.mockToBillingVerifyProfileResponseList,
    };
  }),
}));

vi.mock('../../src/services/userService', () => ({
  UserService: vi.fn().mockImplementation(function () {
    return {
      findById: hoisted.mockFindById,
    };
  }),
}));

vi.mock('../../src/utils', () => ({
  setEndUserAttributes: hoisted.mockSetEndUserAttributes,
  ApiResponse: {
    success: vi.fn(
      (res: Response, data: unknown, _msg: string, code: string, status = 200, state?: string) =>
        res.status(status).json({ status: 'success', code, state, data }),
    ),
    failure: vi.fn((res: Response, message: string, code: string, status: number, state?: string) =>
      res.status(status).json({ status: 'failure', message, code, state }),
    ),
    error: vi.fn(
      (
        res: Response,
        message: string,
        code: string,
        status: number,
        _details?: unknown,
        state?: string,
      ) => res.status(status).json({ status: 'error', message, code, state }),
    ),
  },
  ErrorCodeUtiles: {
    INVALID_SERVICE_CODE: {
      code: 'INVALID_SERVICE_CODE',
      statusCode: 400,
      message: 'Invalid service code',
    },
    OTP_NOT_VERIFIED: {
      code: 'OTP_NOT_VERIFIED',
      statusCode: 403,
      message: 'OTP not verified',
    },
    PROFILE_NOT_VERIFIED: {
      code: 'PROFILE_NOT_VERIFIED',
      statusCode: 403,
      message: 'user not complete profile',
    },
  },
}));

import { VerifyTokenController } from '../../src/controller/verifyTokenController';

const USER_ID = 'user-1';
const SERVICE_CODE = 'integration-test-service';
const SESSION_ID = 'session-1';

function billingRequest(
  headers: Record<string, string> = { 'service-code': SERVICE_CODE },
  auth: Record<string, unknown> = { sub: USER_ID, sessionId: SESSION_ID },
) {
  return {
    auth,
    headers,
  } as unknown as Request;
}

// A verify_token row as findByUserId returns it: by default the caller's own
// session (req.auth.sessionId), live and fully verified.
function sessionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: SESSION_ID,
    userId: USER_ID,
    deviceId: 'device-1',
    otpVerify: true,
    profileVerify: true,
    status: 'success',
    isLogout: false,
    ...overrides,
  };
}

// The same account's sessions on other devices: logout keeps the row.
const loggedOutElsewhere = sessionRow({
  id: 'session-old',
  deviceId: 'device-old',
  status: 'unauth',
  isLogout: true,
});
const onboardingElsewhere = sessionRow({
  id: 'session-new',
  deviceId: 'device-new',
  otpVerify: false,
  profileVerify: false,
  status: 'unauth',
});
const verifiedElsewhere = sessionRow({ id: 'session-other', deviceId: 'device-other' });

function makeRes() {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  return {
    req: { headers: { 'service-code': SERVICE_CODE } } as unknown as Request,
    res: { status, locals: {} } as unknown as Response,
    status,
    json,
  };
}

const verifiedToken = {
  uuid: USER_ID,
  deviceId: 'device-1',
  otpVerify: true,
  profileVerify: true,
  TokenStatus: 'success',
  isLogout: false,
  role: 'user',
};

describe('VerifyTokenController.list', () => {
  let controller: VerifyTokenController;

  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockToResponseList.mockImplementation((tokens: unknown[]) => tokens);
    hoisted.mockFindById.mockResolvedValue(null);
    controller = new VerifyTokenController();
  });

  it('returns 401 when req.auth is missing', async () => {
    const req = { auth: undefined } as unknown as Request;
    const { res, status } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(hoisted.mockFindByUserId).not.toHaveBeenCalled();
  });

  it('returns 401 when req.auth.sub is missing', async () => {
    const req = { auth: {} } as unknown as Request;
    const { res, status } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(hoisted.mockFindByUserId).not.toHaveBeenCalled();
  });

  it('looks up tokens using the authenticated user id, stringified', async () => {
    hoisted.mockFindByUserId.mockResolvedValue([]);
    const req = {
      auth: { sub: USER_ID },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res } = makeRes();

    await controller.list(req, res);

    expect(hoisted.mockFindByUserId).toHaveBeenCalledWith(USER_ID);
  });

  it('does not update the database with the header service code', async () => {
    hoisted.mockFindByUserId.mockResolvedValue([]);
    hoisted.mockFindById.mockResolvedValue({ serviceCode: SERVICE_CODE });
    const req = {
      auth: { sub: USER_ID },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res } = makeRes();

    await controller.list(req, res);

    expect(hoisted.mockFindById).toHaveBeenCalledWith(USER_ID);
  });

  it('returns 400 INVALID_SERVICE_CODE when the header does not match the stored service code', async () => {
    hoisted.mockFindById.mockResolvedValue({ serviceCode: 'stored-service-code' });
    const req = {
      auth: { sub: USER_ID },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'INVALID_SERVICE_CODE', message: 'Invalid service code' }),
    );
    expect(hoisted.mockFindByUserId).not.toHaveBeenCalled();
  });

  it('proceeds when the user has no stored service code yet, regardless of the header', async () => {
    hoisted.mockFindById.mockResolvedValue({ serviceCode: null });
    hoisted.mockFindByUserId.mockResolvedValue([{}]);
    hoisted.mockToResponseList.mockReturnValue([verifiedToken]);
    const req = {
      auth: { sub: USER_ID },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res, status } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(200);
  });

  it('returns 404 when the user has no verify tokens', async () => {
    hoisted.mockFindByUserId.mockResolvedValue([]);
    hoisted.mockToResponseList.mockReturnValue([]);
    const req = {
      auth: { sub: USER_ID },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res, status } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(404);
  });

  it('returns 401 when any token has otpVerify false', async () => {
    hoisted.mockFindByUserId.mockResolvedValue([{}]);
    hoisted.mockToResponseList.mockReturnValue([{ ...verifiedToken, otpVerify: false }]);
    const req = {
      auth: { sub: USER_ID },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res, status } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(401);
  });

  it('returns 401 when any token has profileVerify false', async () => {
    hoisted.mockFindByUserId.mockResolvedValue([{}]);
    hoisted.mockToResponseList.mockReturnValue([{ ...verifiedToken, profileVerify: false }]);
    const req = {
      auth: { sub: USER_ID },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res, status } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(401);
  });

  it('returns 200 with the verify token list when all tokens are fully verified', async () => {
    hoisted.mockFindById.mockResolvedValue({ serviceCode: SERVICE_CODE, userId: '12345678' });
    hoisted.mockFindByUserId.mockResolvedValue([{}]);
    hoisted.mockToResponseList.mockReturnValue([verifiedToken]);
    const req = {
      auth: { sub: USER_ID },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'VERIFY_TOKEN_LIST_SUCCESS',
        state: 'user_verify_token_list',
        data: [{ ...verifiedToken, userId: '12345678', serviceCode: SERVICE_CODE }],
      }),
    );
  });

  it('tags the trace with the verified account id and the user role only', async () => {
    hoisted.mockFindByUserId.mockResolvedValue([{}]);
    hoisted.mockToResponseList.mockReturnValue([verifiedToken]);
    const req = {
      auth: { sub: USER_ID, deviceId: 'device-1' },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res } = makeRes();

    await controller.list(req, res);

    expect(hoisted.mockSetEndUserAttributes).toHaveBeenCalledTimes(1);
    expect(hoisted.mockSetEndUserAttributes).toHaveBeenCalledWith('user', USER_ID);
  });

  it('does not tag the trace when the request is unauthenticated', async () => {
    const req = { auth: undefined } as unknown as Request;
    const { res } = makeRes();

    await controller.list(req, res);

    expect(hoisted.mockSetEndUserAttributes).not.toHaveBeenCalled();
  });

  it('returns 500 when the service throws an Error', async () => {
    hoisted.mockFindByUserId.mockRejectedValue(new Error('DB unavailable'));
    const req = {
      auth: { sub: USER_ID },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Internal server error',
        state: 'user_verify_token_list',
      }),
    );
  });

  it('returns a generic 500 message when the service throws a non-Error', async () => {
    hoisted.mockFindByUserId.mockRejectedValue('boom');
    const req = {
      auth: { sub: USER_ID },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Internal server error' }),
    );
  });
});

describe('VerifyTokenController.list with the user loaded by the auth middleware', () => {
  let controller: VerifyTokenController;

  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockToResponseList.mockImplementation((tokens: unknown[]) => tokens);
    controller = new VerifyTokenController();
  });

  describe('VerifyTokenController.billingVerifyProfile', () => {
    let controller: VerifyTokenController;

    beforeEach(() => {
      vi.clearAllMocks();
      hoisted.mockFindById.mockResolvedValue({ userId: '12345678', serviceCode: SERVICE_CODE });
      hoisted.mockToBillingVerifyProfileResponseList.mockImplementation(
        (tokens: unknown[]) => tokens,
      );
      controller = new VerifyTokenController();
    });

    it("returns the caller's own session when it is complete and successful", async () => {
      const session = sessionRow();
      hoisted.mockFindByUserId.mockResolvedValue([session]);
      const req = billingRequest();
      const { res, status, json } = makeRes();

      await controller.billingVerifyProfile(req, res);

      expect(status).toHaveBeenCalledWith(200);
      expect(hoisted.mockToBillingVerifyProfileResponseList).toHaveBeenCalledWith(
        [session],
        '12345678',
        SERVICE_CODE,
      );
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'VERIFY_PROFILE_LIST_SUCCESS',
          state: 'user_verify_profile_list',
          data: [session],
        }),
      );
    });

    it("ignores the account's other sessions, logged out or still onboarding", async () => {
      const session = sessionRow();
      hoisted.mockFindByUserId.mockResolvedValue([
        loggedOutElsewhere,
        onboardingElsewhere,
        session,
      ]);
      const req = billingRequest();
      const { res, status } = makeRes();

      await controller.billingVerifyProfile(req, res);

      expect(status).toHaveBeenCalledWith(200);
      expect(hoisted.mockToBillingVerifyProfileResponseList).toHaveBeenCalledWith(
        [session],
        '12345678',
        SERVICE_CODE,
      );
    });

    it.each([
      [
        "the caller's session is logged out",
        { sub: USER_ID, sessionId: SESSION_ID },
        [sessionRow({ status: 'unauth', isLogout: true }), verifiedElsewhere],
      ],
      [
        "the caller's session is not one of the account's",
        { sub: USER_ID, sessionId: SESSION_ID },
        [verifiedElsewhere],
      ],
      ['the request names no session', { sub: USER_ID }, [sessionRow(), verifiedElsewhere]],
    ])('returns 401 UNAUTHORIZED when %s', async (_case, auth, rows) => {
      hoisted.mockFindByUserId.mockResolvedValue(rows);
      const req = billingRequest(undefined, auth);
      const { res, status, json } = makeRes();

      await controller.billingVerifyProfile(req, res);

      expect(status).toHaveBeenCalledWith(401);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'UNAUTHORIZED', state: 'user_verify_profile_list' }),
      );
      expect(hoisted.mockToBillingVerifyProfileResponseList).not.toHaveBeenCalled();
    });

    it.each([
      ['otpVerify is false', { otpVerify: false, status: 'unauth' }, 'OTP_NOT_VERIFIED'],
      [
        'profileVerify is false',
        { profileVerify: false, status: 'unauth' },
        'PROFILE_NOT_VERIFIED',
      ],
      ['TokenStatus is unauth, not logged out', { status: 'unauth' }, 'PROFILE_NOT_VERIFIED'],
    ])(
      "returns 403 when the caller's live session %s, whatever other devices say",
      async (_case, overrides, code) => {
        hoisted.mockFindByUserId.mockResolvedValue([sessionRow(overrides), verifiedElsewhere]);
        const req = billingRequest();
        const { res, status, json } = makeRes();

        await controller.billingVerifyProfile(req, res);

        expect(status).toHaveBeenCalledWith(403);
        expect(json).toHaveBeenCalledWith(
          expect.objectContaining({ code, state: 'user_verify_profile_list' }),
        );
        expect(hoisted.mockToBillingVerifyProfileResponseList).not.toHaveBeenCalled();
      },
    );

    it('requires service-code', async () => {
      const req = billingRequest({});
      const { res, status, json } = makeRes();

      await controller.billingVerifyProfile(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'VALIDATION_ERROR' }),
      );
      expect(hoisted.mockFindByUserId).not.toHaveBeenCalled();
    });

    it('rejects a service-code that does not match the stored value', async () => {
      hoisted.mockFindById.mockResolvedValue({ serviceCode: 'stored-service-code' });
      const req = billingRequest();
      const { res, status, json } = makeRes();

      await controller.billingVerifyProfile(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'INVALID_SERVICE_CODE' }),
      );
      expect(hoisted.mockFindByUserId).not.toHaveBeenCalled();
    });
  });

  it('answers from req.authUser without querying the user again', async () => {
    hoisted.mockFindByUserId.mockResolvedValue([{}]);
    hoisted.mockToResponseList.mockReturnValue([verifiedToken]);
    const req = {
      auth: { sub: USER_ID },
      authUser: { serviceCode: SERVICE_CODE, userId: '12345678' },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.list(req, res);

    expect(hoisted.mockFindById).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [{ ...verifiedToken, userId: '12345678', serviceCode: SERVICE_CODE }],
      }),
    );
  });

  describe('VerifyTokenController.billingVerifyToken', () => {
    let controller: VerifyTokenController;

    beforeEach(() => {
      vi.clearAllMocks();
      hoisted.mockFindById.mockResolvedValue({ serviceCode: SERVICE_CODE, userId: '12345678' });
      hoisted.mockToBillingResponseList.mockImplementation((tokens: unknown[]) => tokens);
      controller = new VerifyTokenController();
    });

    it("returns the caller's own session, ignoring the account's other sessions", async () => {
      const session = sessionRow();
      hoisted.mockFindByUserId.mockResolvedValue([
        loggedOutElsewhere,
        onboardingElsewhere,
        session,
      ]);
      const req = billingRequest();
      const { res, status, json } = makeRes();

      await controller.billingVerifyToken(req, res);

      expect(status).toHaveBeenCalledWith(200);
      expect(hoisted.mockToBillingResponseList).toHaveBeenCalledWith(
        [session],
        '12345678',
        SERVICE_CODE,
      );
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ state: 'user_verify_token', data: [session] }),
      );
    });

    it('lets a session whose profile is not verified yet create a subscription', async () => {
      const session = sessionRow({ profileVerify: false, status: 'unauth' });
      hoisted.mockFindByUserId.mockResolvedValue([session]);
      const req = billingRequest();
      const { res, status } = makeRes();

      await controller.billingVerifyToken(req, res);

      expect(status).toHaveBeenCalledWith(200);
      expect(hoisted.mockToBillingResponseList).toHaveBeenCalledWith(
        [session],
        '12345678',
        SERVICE_CODE,
      );
    });

    it.each([
      [
        "the caller's session is logged out",
        { sub: USER_ID, sessionId: SESSION_ID },
        [sessionRow({ status: 'unauth', isLogout: true }), verifiedElsewhere],
      ],
      [
        "the caller's session is not one of the account's",
        { sub: USER_ID, sessionId: SESSION_ID },
        [verifiedElsewhere],
      ],
      ['the request names no session', { sub: USER_ID }, [sessionRow(), verifiedElsewhere]],
    ])('returns 401 UNAUTHORIZED when %s', async (_case, auth, rows) => {
      hoisted.mockFindByUserId.mockResolvedValue(rows);
      const req = billingRequest(undefined, auth);
      const { res, status, json } = makeRes();

      await controller.billingVerifyToken(req, res);

      expect(status).toHaveBeenCalledWith(401);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'UNAUTHORIZED', state: 'user_verify_token' }),
      );
      expect(hoisted.mockToBillingResponseList).not.toHaveBeenCalled();
    });

    it("returns 403 OTP_NOT_VERIFIED when the caller's live session has otpVerify false", async () => {
      hoisted.mockFindByUserId.mockResolvedValue([
        sessionRow({ otpVerify: false, status: 'unauth' }),
        verifiedElsewhere,
      ]);
      const req = billingRequest();
      const { res, status, json } = makeRes();

      await controller.billingVerifyToken(req, res);

      expect(status).toHaveBeenCalledWith(403);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'OTP_NOT_VERIFIED', state: 'user_verify_token' }),
      );
      expect(hoisted.mockToBillingResponseList).not.toHaveBeenCalled();
    });

    it('requires service-code', async () => {
      const req = billingRequest({});
      const { res, status, json } = makeRes();

      await controller.billingVerifyToken(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'VALIDATION_ERROR' }));
      expect(hoisted.mockFindByUserId).not.toHaveBeenCalled();
    });

    it('rejects a service-code that does not match the stored value', async () => {
      hoisted.mockFindById.mockResolvedValue({ serviceCode: 'stored-service-code' });
      const req = billingRequest();
      const { res, status, json } = makeRes();

      await controller.billingVerifyToken(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'INVALID_SERVICE_CODE' }));
      expect(hoisted.mockFindByUserId).not.toHaveBeenCalled();
    });
  });

  it('still rejects a service-code mismatch, before any query', async () => {
    const req = {
      auth: { sub: USER_ID },
      authUser: { serviceCode: 'stored-service-code' },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res, status } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(hoisted.mockFindById).not.toHaveBeenCalled();
    expect(hoisted.mockFindByUserId).not.toHaveBeenCalled();
  });
});
