import { Response } from 'express';
import { Language } from '../enum';
import { translateMessage } from './translate.helper';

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
}

export interface ApiErrorResponse {
  status: 'error';
  message: string;
  code: string;
}

export type ApiResponseEnvelope<T = unknown> =
  ApiSuccessResponse<T> | ApiFailureResponse | ApiErrorResponse;

function resolveLang(res: Response): Language {
  return (res.locals?.lang as Language | undefined) ?? Language.EN;
}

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
      message: translateMessage(message, resolveLang(res)),
      code,
      data,
    });
  }

  static failure(res: Response, message: string, code: string, statusCode = 400): void {
    res.status(statusCode).json({
      status: 'failure',
      message: translateMessage(message, resolveLang(res)),
      code,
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
      message: translateMessage(message, resolveLang(res)),
      code,
      details,
    });
  }
}
