import { Request, Response } from 'express';
import { AppDataSource } from '../config';
import { OtpVerification } from '../entities';
import { UserVerifyTokenService, VerifyTokenResponse } from '../services/userVerifyTokenService';
import { UserService } from '../services/userService';
import { ApiResponse, ErrorCodeUtiles, setEndUserAttributes } from '../utils';

interface BillingVerifyTokenResponse {
  uuid: string;
  deviceId: string;
  otpVerify: boolean;
  isLogout: boolean;
  userId?: string;
  serviceCode?: string;
}

export class VerifyTokenController {
  private verifyTokenService = new UserVerifyTokenService();
  private userService = new UserService();

  constructor() {
    this.list = this.list.bind(this);
    this.billingVerifyToken = this.billingVerifyToken.bind(this);
  }

  async list(req: Request, res: Response) {
    const state = 'user_verify_token_list';
    try {
      const userId = req.auth?.sub;
      if (!userId) {
        return ApiResponse.failure(res, 'Unauthorized', 'UNAUTHORIZED', 401, state);
      }
      setEndUserAttributes('user', userId);
      const serviceCode = (req.headers['service-code'] as string | undefined)?.trim();
      const user = req.authUser ?? (await this.userService.findById(String(userId)));
      if (user?.serviceCode && user.serviceCode !== serviceCode) {
        const { message, code, statusCode } = ErrorCodeUtiles.INVALID_SERVICE_CODE;
        return ApiResponse.failure(res, message, code, statusCode, state);
      }
      const tokens = await this.verifyTokenService.findByUserId(String(userId));
      const data = this.verifyTokenService.toResponseList(tokens).map((t) => ({
        ...t,
        userId: user?.userId,
        serviceCode: user?.serviceCode ?? serviceCode,
      }));
      if (!data.length) {
        return ApiResponse.failure(res, 'Verify token not found', 'NOT_FOUND', 404, state);
      }
      const incomplete = data.find((t) => !t.otpVerify || !t.profileVerify);
      if (incomplete) {
        return ApiResponse.failure(res, 'user not complete profile', 'unauthorized', 401, state);
      }
      return ApiResponse.success<VerifyTokenResponse[]>(
        res,
        data,
        'Verify tokens retrieved successfully',
        'VERIFY_TOKEN_LIST_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return ApiResponse.error(
        res,
        err instanceof Error ? err.message : 'Internal server error',
        'INTERNAL_SERVER_ERROR',
        500,
        undefined,
        state,
      );
    }
  }

  async billingVerifyToken(req: Request, res: Response): Promise<void> {
    const state = 'user_verify_token';
    try {
      const userId = req.auth?.sub;
      if (!userId) {
        ApiResponse.failure(res, 'Unauthorized', 'UNAUTHORIZED', 401, state);
        return;
      }

      setEndUserAttributes('user', userId);

      const user = req.authUser ?? (await this.userService.findById(String(userId)));
      const latestOtp = await AppDataSource.getRepository(OtpVerification).findOne({
        where: { userId: String(userId) },
        order: { updatedAt: 'DESC' },
      });

      if (!latestOtp?.verified) {
        ApiResponse.failure(res, 'Unauthorized', 'UNAUTHORIZED', 401, state);
        return;
      }

      const tokens = await this.verifyTokenService.findByUserId(String(userId));
      if (!tokens.length) {
        ApiResponse.failure(res, 'Unauthorized', 'UNAUTHORIZED', 401, state);
        return;
      }

      const data: BillingVerifyTokenResponse[] = tokens.map((token) => ({
        uuid: token.id,
        deviceId: token.deviceId,
        otpVerify: true,
        isLogout: token.isLogout,
        userId: user?.userId,
        serviceCode: user?.serviceCode,
      }));

      ApiResponse.success(
        res,
        data,
        'Verify tokens billing successfully',
        'VERIFY_TOKEN_LIST_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      ApiResponse.error(
        res,
        err instanceof Error ? err.message : 'Internal server error',
        'INTERNAL_SERVER_ERROR',
        500,
        undefined,
        state,
      );
    }
  }
}
