import { Response } from 'express';

export type ApiStatus = 'success' | 'failure' | 'error';

export interface ApiError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface ApiSuccessResponse<T = unknown> {
  status: 'success';
  message: string;
  code: string;
  data: T;
}

export interface ApiFailureResponse {
  status: 'failure';
  message: string;
  code: string;
  error: ApiError;
}

export interface ApiErrorResponse {
  status: 'error';
  message: string;
  code: string;
  error: ApiError;
}

export type ApiResponseEnvelope<T = unknown> =
  | ApiSuccessResponse<T>
  | ApiFailureResponse
  | ApiErrorResponse;

export class ApiResponse {
  static success<T>(
    res: Response,
    data: T,
    message = 'Operation completed successfully',
    code = 'SUCCESS',
    statusCode = 200,
  ): void {
    res.status(statusCode).json({
      status: 'success',
      message,
      code,
      data,
    });
  }

  static failure(
    res: Response,
    message: string,
    code: string,
    statusCode = 400,
    details?: Record<string, unknown>,
  ): void {
    res.status(statusCode).json({
      status: 'failure',
      message,
      code,
      error: { code, message, details },
    });
  }

  static error(
    res: Response,
    message: string,
    code: string,
    statusCode = 500,
    details?: Record<string, unknown>,
  ): void {
    res.status(statusCode).json({
      status: 'error',
      message,
      code,
      error: { code, message, details },
    });
  }
}
