import { Request, Response } from 'express';
import {
  MechanicVerifyTokenService,
  MechanicVerifyTokenResponse,
} from '../services/mechanicVerifyTokenService';
import { ApiResponse } from '../utils';

export class MechanicVerifyTokenController {
  private verifyTokenService = new MechanicVerifyTokenService();

  constructor() {
    this.getById = this.getById.bind(this);
    this.list = this.list.bind(this);
  }

  async getById(req: Request, res: Response) {
    try {
      const { id } = req.params;
      if (!id) {
        return ApiResponse.failure(res, 'Missing id parameter', 'VALIDATION_ERROR', 400);
      }
      const tokens = await this.verifyTokenService.findByMechanicId(String(id));
      const data = this.verifyTokenService.toResponseList(tokens);
      if (!data.length) {
        return ApiResponse.failure(res, 'Verify token not found', 'NOT_FOUND', 404);
      }
      const incomplete = data.find((t) => !t.otpVerify || !t.profileVerify);
      if (incomplete) {
        return ApiResponse.failure(res, 'mechanic not complete profile', 'unauthorized', 401);
      }
      return ApiResponse.success<MechanicVerifyTokenResponse[]>(
        res,
        data,
        'Verify tokens retrieved successfully',
        'VERIFY_TOKEN_GET_SUCCESS',
      );
    } catch (err) {
      return ApiResponse.error(
        res,
        err instanceof Error ? err.message : 'Internal server error',
        'INTERNAL_SERVER_ERROR',
        500,
      );
    }
  }

  async list(req: Request, res: Response) {
    try {
      const tokens = await this.verifyTokenService.findAll();
      const data = this.verifyTokenService.toResponseList(tokens);
      if (!data.length) {
        return ApiResponse.failure(res, 'Verify token not found', 'NOT_FOUND', 404);
      }
      const incomplete = data.find((t) => !t.otpVerify || !t.profileVerify);
      if (incomplete) {
        return ApiResponse.failure(res, 'mechanic not complete profile', 'unauthorized', 401);
      }
      return ApiResponse.success<MechanicVerifyTokenResponse[]>(
        res,
        data,
        'Verify tokens retrieved successfully',
        'VERIFY_TOKEN_LIST_SUCCESS',
      );
    } catch (err) {
      return ApiResponse.error(
        res,
        err instanceof Error ? err.message : 'Internal server error',
        'INTERNAL_SERVER_ERROR',
        500,
      );
    }
  }
}
