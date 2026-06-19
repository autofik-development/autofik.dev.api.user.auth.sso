import jwt from 'jsonwebtoken';
import { NextFunction, Request, Response } from 'express';
import { ErrorCodeUtiles } from '../utils';

export interface AccessTokenPayload {
  sub: string;
  deviceId: string;
  role: string;
  sessionId: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AccessTokenPayload;
    }
  }
}

const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret';

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const auth = req.headers.authorization;
  const match = auth?.match(/^Bearer (.+)$/i);

  if (!match) {
    return res.status(401).json({
      error: 'Missing bearer token',
      code: ErrorCodeUtiles.INVALID_TOKEN.code,
    });
  }

  try {
    // During transition: try JWT_SECRET first (local dev), then decode without verify (authentik-issued)
    let payload: AccessTokenPayload;
    try {
      payload = jwt.verify(match[1], JWT_SECRET) as AccessTokenPayload;
    } catch {
      payload = jwt.decode(match[1]) as AccessTokenPayload;
      if (!payload) throw new Error('Invalid token');
    }
    req.auth = payload;
    return next();
  } catch {
    return res.status(401).json({
      error: ErrorCodeUtiles.INVALID_TOKEN.message,
      code: ErrorCodeUtiles.INVALID_TOKEN.code,
    });
  }
}
