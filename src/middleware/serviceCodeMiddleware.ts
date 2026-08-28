import { NextFunction, Request, Response } from 'express';
import { ApiResponse, ErrorCodeUtiles } from '../utils';

declare global {
  namespace Express {
    interface Locals {
      serviceCode: string;
    }
  }
}

function getAllowedServiceCodes(): string[] {
  return (process.env.SERVICE_CODES || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

// Every microservice that calls this API through the gateway is assigned a
// service code by the gateway, sent as the `service-code` header. Used both
// to identify the caller (res.locals.serviceCode, for logs/tracing) and to
// reject calls from unregistered callers.
export function requireServiceCode(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers['service-code'];
  const code = (Array.isArray(header) ? header[0] : header)?.trim();

  const allowed = getAllowedServiceCodes();

  if (!code || !allowed.includes(code)) {
    ApiResponse.failure(
      res,
      ErrorCodeUtiles.INVALID_SERVICE_CODE.message,
      ErrorCodeUtiles.INVALID_SERVICE_CODE.code,
      ErrorCodeUtiles.INVALID_SERVICE_CODE.statusCode,
    );
    return;
  }

  res.locals.serviceCode = code;
  next();
}
