import jwt from 'jsonwebtoken';
import jwksRsa from 'jwks-rsa';
import { NextFunction, Request, Response } from 'express';
import { AppDataSource } from '../database/config';
import { User } from '../entities/user';
import { VerifyToken } from '../entities';
import { TokenStatus } from '../enum';
import { AccessTokenPayload, ErrorCodeUtiles } from '../utils';

declare global {
  namespace Express {
    interface Request {
      auth?: AccessTokenPayload;
    }
  }
}

const baseUrl = (process.env.AUTHENTIK_URL || '').replace(/\/$/, '');
const slug = process.env.AUTHENTIK_APP_SLUG || 'authentik-user';

const jwksClient = jwksRsa({
  jwksUri: `${baseUrl}/application/o/${slug}/jwks/`,
  cache: true,
  rateLimit: true,
});

const UNAUTHORIZED = (res: Response) =>
  res.status(401).json({
    error: ErrorCodeUtiles.INVALID_TOKEN.message,
    code: ErrorCodeUtiles.INVALID_TOKEN.code,
  });

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const auth = req.headers.authorization;
  const match = auth?.match(/^Bearer (.+)$/i);

  if (!match) {
    res
      .status(401)
      .json({ error: 'Missing bearer token', code: ErrorCodeUtiles.INVALID_TOKEN.code });
    return;
  }

  const token = match[1];

  // Refresh token path: token is a session UUID
  if (UUID_RE.test(token)) {
    try {
      const tokenRepo = AppDataSource.getRepository(VerifyToken);
      const session = await tokenRepo.findOne({
        where: { id: token, status: TokenStatus.SUCCESS },
        relations: { user: true },
      });

      if (!session?.user) {
        UNAUTHORIZED(res);
        return;
      }

      req.auth = {
        sub: session.user.id,
        deviceId: session.deviceId,
        role: session.user.role,
        sessionId: session.id,
      };

      next();
    } catch {
      UNAUTHORIZED(res);
    }
    return;
  }

  // Access token path: Authentik JWT verified via JWKS
  try {
    const decoded = jwt.decode(token, { complete: true });
    const kid = (decoded?.header as jwt.JwtHeader)?.kid;

    const signingKey = await jwksClient.getSigningKey(kid);
    const publicKey = signingKey.getPublicKey();

    const issuer = `${baseUrl}/application/o/${slug}/`;
    const audience = process.env.AUTHENTIK_CLIENT_ID;

    const payload = jwt.verify(token, publicKey, { issuer, audience }) as Record<string, unknown>;
    const preferredUsername = payload.preferred_username as string | undefined;

    if (!preferredUsername) {
      UNAUTHORIZED(res);
      return;
    }

    const phone = `+${preferredUsername}`;
    const userRepo = AppDataSource.getRepository(User);
    const user = await userRepo.findOne({ where: { phoneNumber: phone } });

    if (!user) {
      UNAUTHORIZED(res);
      return;
    }

    const tokenRepo = AppDataSource.getRepository(VerifyToken);
    const session = await tokenRepo.findOne({
      where: { userId: user.id, status: TokenStatus.SUCCESS },
      order: { updatedAt: 'DESC' },
    });

    req.auth = {
      sub: user.id,
      deviceId: session?.deviceId ?? '',
      role: user.role,
      sessionId: session?.id ?? '',
    };

    next();
  } catch (err) {
    console.error('[requireAuth] JWT verification failed:', err instanceof Error ? err.message : err);
    UNAUTHORIZED(res);
  }
}
