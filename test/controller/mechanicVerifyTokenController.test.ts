import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const hoisted = vi.hoisted(() => ({
  mockFindByMechanicId: vi.fn(async (): Promise<unknown[]> => []),
  mockFindAll: vi.fn(async (): Promise<unknown[]> => []),
  mockToResponseList: vi.fn((tokens: unknown[]) => tokens),
}));

vi.mock('../../src/services/mechanicVerifyTokenService', () => ({
  MechanicVerifyTokenService: vi.fn().mockImplementation(function () {
    return {
      findByMechanicId: hoisted.mockFindByMechanicId,
      findAll: hoisted.mockFindAll,
      toResponseList: hoisted.mockToResponseList,
    };
  }),
}));

vi.mock('../../src/utils', () => ({
  ApiResponse: {
    success: vi.fn((res: Response, data: unknown, _msg: string, code: string) =>
      res.status(200).json({ status: 'success', code, data }),
    ),
    failure: vi.fn((res: Response, message: string, code: string, status: number) =>
      res.status(status).json({ status: 'failure', message, code }),
    ),
    error: vi.fn((res: Response, message: string, code: string, status: number) =>
      res.status(status).json({ status: 'error', message, code }),
    ),
  },
}));

import { MechanicVerifyTokenController } from '../../src/controller/mechanicVerifyTokenController';

const MECHANIC_ID = 'mechanic-1';

function makeRes() {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  return { res: { status } as unknown as Response, status, json };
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

describe('MechanicVerifyTokenController', () => {
  let controller: MechanicVerifyTokenController;

  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockToResponseList.mockImplementation((tokens: unknown[]) => tokens);
    controller = new MechanicVerifyTokenController();
  });

  describe('getById', () => {
    it('returns 400 when the id param is missing', async () => {
      const req = { params: {} } as unknown as Request;
      const { res, status } = makeRes();

      await controller.getById(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockFindByMechanicId).not.toHaveBeenCalled();
    });

    it('looks up tokens using the id param, stringified', async () => {
      hoisted.mockFindByMechanicId.mockResolvedValue([]);
      const req = { params: { id: MECHANIC_ID } } as unknown as Request;
      const { res } = makeRes();

      await controller.getById(req, res);

      expect(hoisted.mockFindByMechanicId).toHaveBeenCalledWith(MECHANIC_ID);
    });

    it('returns 404 when the mechanic has no verify tokens', async () => {
      hoisted.mockFindByMechanicId.mockResolvedValue([]);
      hoisted.mockToResponseList.mockReturnValue([]);
      const req = { params: { id: MECHANIC_ID } } as unknown as Request;
      const { res, status } = makeRes();

      await controller.getById(req, res);

      expect(status).toHaveBeenCalledWith(404);
    });

    it('returns 401 "mechanic not complete profile" when any token has otpVerify false', async () => {
      hoisted.mockFindByMechanicId.mockResolvedValue([{}]);
      hoisted.mockToResponseList.mockReturnValue([{ ...verifiedToken, otpVerify: false }]);
      const req = { params: { id: MECHANIC_ID } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.getById(req, res);

      expect(status).toHaveBeenCalledWith(401);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'mechanic not complete profile' }),
      );
    });

    it('returns 401 when any token has profileVerify false', async () => {
      hoisted.mockFindByMechanicId.mockResolvedValue([{}]);
      hoisted.mockToResponseList.mockReturnValue([{ ...verifiedToken, profileVerify: false }]);
      const req = { params: { id: MECHANIC_ID } } as unknown as Request;
      const { res, status } = makeRes();

      await controller.getById(req, res);

      expect(status).toHaveBeenCalledWith(401);
    });

    it('returns 200 with the verify token list when all tokens are fully verified', async () => {
      hoisted.mockFindByMechanicId.mockResolvedValue([{}]);
      hoisted.mockToResponseList.mockReturnValue([verifiedToken]);
      const req = { params: { id: MECHANIC_ID } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.getById(req, res);

      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'VERIFY_TOKEN_GET_SUCCESS', data: [verifiedToken] }),
      );
    });

    it('returns 500 when the service throws an Error', async () => {
      hoisted.mockFindByMechanicId.mockRejectedValue(new Error('DB unavailable'));
      const req = { params: { id: MECHANIC_ID } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.getById(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'INTERNAL_SERVER_ERROR', message: 'DB unavailable' }),
      );
    });

    it('returns a generic 500 message when the service throws a non-Error', async () => {
      hoisted.mockFindByMechanicId.mockRejectedValue('boom');
      const req = { params: { id: MECHANIC_ID } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.getById(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ message: 'Internal server error' }));
    });
  });

  describe('list', () => {
    it('returns 404 when there are no verify tokens', async () => {
      hoisted.mockFindAll.mockResolvedValue([]);
      hoisted.mockToResponseList.mockReturnValue([]);
      const req = {} as unknown as Request;
      const { res, status } = makeRes();

      await controller.list(req, res);

      expect(status).toHaveBeenCalledWith(404);
    });

    it('returns 401 "mechanic not complete profile" when any token is incomplete', async () => {
      hoisted.mockFindAll.mockResolvedValue([{}]);
      hoisted.mockToResponseList.mockReturnValue([{ ...verifiedToken, otpVerify: false }]);
      const req = {} as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.list(req, res);

      expect(status).toHaveBeenCalledWith(401);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'mechanic not complete profile' }),
      );
    });

    it('returns 200 with the verify token list when all tokens are fully verified', async () => {
      hoisted.mockFindAll.mockResolvedValue([{}]);
      hoisted.mockToResponseList.mockReturnValue([verifiedToken]);
      const req = {} as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.list(req, res);

      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'VERIFY_TOKEN_LIST_SUCCESS', data: [verifiedToken] }),
      );
    });

    it('returns 500 when the service throws an Error', async () => {
      hoisted.mockFindAll.mockRejectedValue(new Error('DB unavailable'));
      const req = {} as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.list(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'INTERNAL_SERVER_ERROR', message: 'DB unavailable' }),
      );
    });

    it('returns a generic 500 message when the service throws a non-Error', async () => {
      hoisted.mockFindAll.mockRejectedValue('boom');
      const req = {} as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.list(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ message: 'Internal server error' }));
    });
  });
});
