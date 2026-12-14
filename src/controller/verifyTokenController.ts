import { Request, Response } from 'express';
import {
  BillingVerifyProfileResponse,
  BillingVerifyTokenResponse,
  UserVerifyTokenService,
  VerifyTokenResponse,
} from '../services/userVerifyTokenService';
import { UserService } from '../services/userService';
import type { VerifyToken } from '../entities';
import { TokenStatus } from '../enum';
import { ApiResponse, ErrorCodeUtiles, setEndUserAttributes } from '../utils';

export class VerifyTokenController {
  private verifyTokenService = new UserVerifyTokenService();
  private userService = new UserService();

  constructor() {
    this.list = this.list.bind(this);
    this.billingVerifyToken = this.billingVerifyToken.bind(this);
    this.billingVerifyProfile = this.billingVerifyProfile.bind(this);
  }

  private validateBillingServiceCode(
    req: Request,
    res: Response,
    storedServiceCode: string | undefined,
    state: string,
  ): boolean {
    const header = req.headers['service-code'];
    const serviceCode = typeof header === 'string' ? header.trim() : undefined;
    if (!serviceCode) {
      ApiResponse.failure(res, 'service-code header is required', 'VALIDATION_ERROR', 400, state);
      return false;
    }
    if (serviceCode !== storedServiceCode) {
      const { message, code, statusCode } = ErrorCodeUtiles.INVALID_SERVICE_CODE;
      ApiResponse.failure(res, message, code, statusCode, state);
      return false;
    }
    return true;
  }

  // The session the bearer token belongs to, as requireAuthForVerifyToken
  // resolved it (req.auth.sessionId). findByUserId returns every session the
  // account has, one per device, and logging out keeps the row (status unauth,
  // isLogout true), so only this one says anything about the caller. Judging
  // every row refused a fully verified caller as soon as any other device had
  // logged out or not finished verifying.
  private callerSession(req: Request, tokens: VerifyToken[]): VerifyToken | undefined {
    const sessionId = req.auth?.sessionId;
    return sessionId ? tokens.find((token) => token.id === sessionId) : undefined;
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

  async billingVerifyToken(req: Request, res: Response) {
    const state = 'user_verify_token';
    try {
      const userId = req.auth?.sub;
      if (!userId) {
        return ApiResponse.failure(res, 'Unauthorized', 'UNAUTHORIZED', 401, state);
      }

      setEndUserAttributes('user', userId);
      const user = req.authUser ?? (await this.userService.findById(String(userId)));
      if (!this.validateBillingServiceCode(req, res, user?.serviceCode, state)) return;
      const tokens = await this.verifyTokenService.findByUserId(String(userId));
      const session = this.callerSession(req, tokens);

      if (!session || session.isLogout) {
        return ApiResponse.failure(res, 'Unauthorized', 'UNAUTHORIZED', 401, state);
      }
      // Create subscription is allowed before the profile is verified, so the
      // profile is not checked here.
      if (!session.otpVerify) {
        const { message, code, statusCode } = ErrorCodeUtiles.OTP_NOT_VERIFIED;
        return ApiResponse.failure(res, message, code, statusCode, state);
      }

      const data = this.verifyTokenService.toBillingResponseList(
        [session],
        user?.userId,
        user?.serviceCode,
      );
      return ApiResponse.success<BillingVerifyTokenResponse[]>(
        res,
        data,
        'Verify tokens billing successfully',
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

  async billingVerifyProfile(req: Request, res: Response) {
    const state = 'user_verify_profile_list';
    try {
      const userId = req.auth?.sub;
      if (!userId) {
        return ApiResponse.failure(res, 'Unauthorized', 'UNAUTHORIZED', 401, state);
      }

      setEndUserAttributes('user', userId);
      const user = req.authUser ?? (await this.userService.findById(String(userId)));
      if (!this.validateBillingServiceCode(req, res, user?.serviceCode, state)) return;
      const tokens = await this.verifyTokenService.findByUserId(String(userId));
      const session = this.callerSession(req, tokens);

      if (!session || session.isLogout) {
        return ApiResponse.failure(res, 'Unauthorized', 'UNAUTHORIZED', 401, state);
      }
      if (!session.otpVerify) {
        const { message, code, statusCode } = ErrorCodeUtiles.OTP_NOT_VERIFIED;
        return ApiResponse.failure(res, message, code, statusCode, state);
      }
      // A session is success only once its OTP and profile are both verified;
      // unauth without isLogout is one still onboarding.
      if (!session.profileVerify || session.status !== TokenStatus.SUCCESS) {
        const { message, code, statusCode } = ErrorCodeUtiles.PROFILE_NOT_VERIFIED;
        return ApiResponse.failure(res, message, code, statusCode, state);
      }

      const data = this.verifyTokenService.toBillingVerifyProfileResponseList(
        [session],
        user?.userId,
        user?.serviceCode,
      );
      return ApiResponse.success<BillingVerifyProfileResponse[]>(
        res,
        data,
        'Verify profile retrieved successfully',
        'VERIFY_PROFILE_LIST_SUCCESS',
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
}
