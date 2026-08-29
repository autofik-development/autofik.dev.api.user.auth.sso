import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const hoisted = vi.hoisted(() => ({
  mockFindByMechanicId: vi.fn(async (): Promise<unknown[]> => []),
  mockToResponseList: vi.fn((tokens: unknown[]) => tokens),
  mockUpdateServiceCode: vi.fn(async () => undefined),
}));

vi.mock('../../src/services/mechanicVerifyTokenService', () => ({
  MechanicVerifyTokenService: vi.fn().mockImplementation(function () {
    return {
      findByMechanicId: hoisted.mockFindByMechanicId,
      toResponseList: hoisted.mockToResponseList,
    };
  }),
}));

vi.mock('../../src/services/mechanicService', () => ({
  MechanicService: vi.fn().mockImplementation(function () {
    return {
      updateServiceCode: hoisted.mockUpdateServiceCode,
    };
  }),
}));

vi.mock('../../src/utils', () => ({
  ApiResponse: {
    success: vi.fn(
      (
        res: Response,
        data: unknown,
        _msg: string,
        code: string,
        status = 200,
        state?: string,
      ) => res.status(status).json({ status: 'success', code, state, data }),
    ),
    failure: vi.fn(
      (res: Response, message: string, code: string, status: number, state?: string) =>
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
}));

import { MechanicVerifyTokenController } from '../../src/controller/mechanicVerifyTokenController';

const MECHANIC_ID = 'mechanic-1';
const SERVICE_CODE = 'integration-test-service';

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
  mechanicId: MECHANIC_ID,
  deviceId: 'device-1',
  otpVerify: true,
  profileVerify: true,
  TokenStatus: 'success',
  isLogout: false,
  role: 'mechanic',
};

describe('MechanicVerifyTokenController.list', () => {
  let controller: MechanicVerifyTokenController;

  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockToResponseList.mockImplementation((tokens: unknown[]) => tokens);
    controller = new MechanicVerifyTokenController();
  });

  it('returns 401 when req.auth is missing', async () => {
    const req = { auth: undefined } as unknown as Request;
    const { res, status } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(hoisted.mockFindByMechanicId).not.toHaveBeenCalled();
  });

  it('returns 401 when req.auth.sub is missing', async () => {
    const req = { auth: {} } as unknown as Request;
    const { res, status } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(hoisted.mockFindByMechanicId).not.toHaveBeenCalled();
  });

  it('looks up tokens using the authenticated mechanic id, stringified', async () => {
    hoisted.mockFindByMechanicId.mockResolvedValue([]);
    const req = { auth: { sub: MECHANIC_ID }, headers: { 'service-code': SERVICE_CODE } } as unknown as Request;
    const { res } = makeRes();

    await controller.list(req, res);

    expect(hoisted.mockFindByMechanicId).toHaveBeenCalledWith(MECHANIC_ID);
  });

  it('persists the service-code header onto the mechanic record', async () => {
    hoisted.mockFindByMechanicId.mockResolvedValue([]);
    const req = { auth: { sub: MECHANIC_ID }, headers: { 'service-code': SERVICE_CODE } } as unknown as Request;
    const { res } = makeRes();

    await controller.list(req, res);

    expect(hoisted.mockUpdateServiceCode).toHaveBeenCalledWith(MECHANIC_ID, SERVICE_CODE);
  });

  it('returns 404 when the mechanic has no verify tokens', async () => {
    hoisted.mockFindByMechanicId.mockResolvedValue([]);
    hoisted.mockToResponseList.mockReturnValue([]);
    const req = { auth: { sub: MECHANIC_ID }, headers: { 'service-code': SERVICE_CODE } } as unknown as Request;
    const { res, status } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(404);
  });

  it('returns 401 "mechanic not complete profile" when any token has otpVerify false', async () => {
    hoisted.mockFindByMechanicId.mockResolvedValue([{}]);
    hoisted.mockToResponseList.mockReturnValue([{ ...verifiedToken, otpVerify: false }]);
    const req = { auth: { sub: MECHANIC_ID }, headers: { 'service-code': SERVICE_CODE } } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'mechanic not complete profile' }),
    );
  });

  it('returns 401 when any token has profileVerify false', async () => {
    hoisted.mockFindByMechanicId.mockResolvedValue([{}]);
    hoisted.mockToResponseList.mockReturnValue([{ ...verifiedToken, profileVerify: false }]);
    const req = { auth: { sub: MECHANIC_ID }, headers: { 'service-code': SERVICE_CODE } } as unknown as Request;
    const { res, status } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(401);
  });

  it('returns 200 with the verify token list when all tokens are fully verified', async () => {
    hoisted.mockFindByMechanicId.mockResolvedValue([{}]);
    hoisted.mockToResponseList.mockReturnValue([verifiedToken]);
    const req = { auth: { sub: MECHANIC_ID }, headers: { 'service-code': SERVICE_CODE } } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'VERIFY_TOKEN_LIST_SUCCESS',
        state: 'mechanic_verify_token_list',
        data: [{ ...verifiedToken, serviceCode: SERVICE_CODE }],
      }),
    );
  });

  it('returns 500 when the service throws an Error', async () => {
    hoisted.mockFindByMechanicId.mockRejectedValue(new Error('DB unavailable'));
    const req = { auth: { sub: MECHANIC_ID }, headers: { 'service-code': SERVICE_CODE } } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'INTERNAL_SERVER_ERROR',
        message: 'DB unavailable',
        state: 'mechanic_verify_token_list',
      }),
    );
  });

  it('returns a generic 500 message when the service throws a non-Error', async () => {
    hoisted.mockFindByMechanicId.mockRejectedValue('boom');
    const req = { auth: { sub: MECHANIC_ID }, headers: { 'service-code': SERVICE_CODE } } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ message: 'Internal server error' }));
  });
});
