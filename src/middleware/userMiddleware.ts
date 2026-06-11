import { NextFunction, Request, Response } from 'express';
import { AccessTokenPayload, SessionService } from '../services/sessionService';
import { AuthErrors } from '../utils/errors';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AccessTokenPayload;
    }
  }
}

const sessionService = new SessionService();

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
      code: AuthErrors.INVALID_TOKEN.code,
    });
  }

  try {
    req.auth = sessionService.verifyAccessToken(match[1]);
    return next();
  } catch {
    return res.status(401).json({
      error: AuthErrors.INVALID_TOKEN.message,
      code: AuthErrors.INVALID_TOKEN.code,
    });
  }
}
