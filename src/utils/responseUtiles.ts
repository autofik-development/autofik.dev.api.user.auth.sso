import { Response } from 'express';

export type ApiStatus = 'success' | 'failure' | 'error';

export interface ApiMeta {
  timestamp: string;
  requestId?: string;
  [key: string]: unknown;
}

export interface ApiError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface ApiSuccessResponse<T = unknown> {
  status: 'success';
  message: string;
  data: T;
  meta: ApiMeta;
}

export interface ApiFailureResponse {
  status: 'failure';
  message: string;
  error: ApiError;
  meta: ApiMeta;
}

export interface ApiErrorResponse {
  status: 'error';
  message: string;
  error: ApiError;
  meta: ApiMeta;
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
    statusCode = 200,
    extraMeta?: Record<string, unknown>,
  ): void {
    res.status(statusCode).json({
      status: 'success',
      message,
      data,
      meta: {
        timestamp: new Date().toISOString(),
        ...extraMeta,
      },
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
      error: { code, message, details },
      meta: {
        timestamp: new Date().toISOString(),
      },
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
      error: { code, message, details },
      meta: {
        timestamp: new Date().toISOString(),
      },
    });
  }
}
