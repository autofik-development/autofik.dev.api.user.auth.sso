import { NextFunction, Request, Response } from 'express';
import { AccessTokenPayload, SessionServiceUtiles } from '../utils';
import { ErrorCodeUtiles } from '../utils';

declare global {
  namespace Express {
    interface Request {
      auth?: AccessTokenPayload;
    }
  }
}

const sessionService = new SessionServiceUtiles();

/**
 * Verifies the `Authorization: Bearer <accessToken>` header and attaches the
 * decoded JWT payload to `req.auth`.
 */
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.get('authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);

  if (!match) {
    return res.status(401).json({
      error: 'Missing bearer token',
      code: ErrorCodeUtiles.INVALID_TOKEN.code,
    });
  }

  try {
    req.auth = sessionService.verifyAccessToken(match[1]);
    return next();
  } catch {
    return res.status(401).json({
      error: ErrorCodeUtiles.INVALID_TOKEN.message,
      code: ErrorCodeUtiles.INVALID_TOKEN.code,
    });
  }
}
