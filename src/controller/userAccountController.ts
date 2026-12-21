import { Request, Response } from 'express';
import { MAX_DELETE_REASON_LENGTH, UserAccountService } from '../services';
import { ApiResponse, AuthError, ErrorCodeUtiles } from '../utils';

export class UserAccountController {
  private accountService = new UserAccountService();

  constructor() {
    this.getAccountAge = this.getAccountAge.bind(this);
    this.deleteAccount = this.deleteAccount.bind(this);
  }

  getAccountAge(req: Request, res: Response) {
    const state = 'user_account_age';
    try {
      const user = req.authUser;
      if (!user) {
        const { message, code } = ErrorCodeUtiles.INVALID_TOKEN;
        return ApiResponse.failure(res, message, code, 401, state);
      }

      return ApiResponse.success(
        res,
        this.accountService.getAccountAge(user),
        'Account age retrieved successfully',
        'ACCOUNT_AGE_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }

  async deleteAccount(req: Request, res: Response) {
    const state = 'user_account_delete';
    try {
      // The account to delete is always the caller's own, never named by the body.
      const user = req.authUser;
      if (!user) {
        return ApiResponse.failure(
          res,
          ErrorCodeUtiles.INVALID_TOKEN.message,
          ErrorCodeUtiles.INVALID_TOKEN.code,
          401,
          state,
        );
      }

      const { reason } = req.body || {};
      const trimmed = typeof reason === 'string' ? reason.trim() : '';
      if (!trimmed) {
        return ApiResponse.failure(res, 'reason is required', 'VALIDATION_ERROR', 400, state);
      }
      if (trimmed.length > MAX_DELETE_REASON_LENGTH) {
        return ApiResponse.failure(
          res,
          `reason must be ${MAX_DELETE_REASON_LENGTH} characters or fewer`,
          'VALIDATION_ERROR',
          400,
          state,
        );
      }

      await this.accountService.deleteAccount(user, trimmed);
      return ApiResponse.success(
        res,
        { deleted: true },
        'Account deleted successfully',
        'ACCOUNT_DELETE_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }

  private handleError(res: Response, err: unknown, state: string) {
    if (err instanceof AuthError) {
      return ApiResponse.failure(res, err.message, err.code, err.statusCode, state);
    }
    console.error(err);
    return ApiResponse.error(
      res,
      'Internal server error',
      'INTERNAL_SERVER_ERROR',
      500,
      undefined,
      state,
      err,
    );
  }
}
