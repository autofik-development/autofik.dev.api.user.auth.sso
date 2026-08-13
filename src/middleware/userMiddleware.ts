import { NextFunction, Request, Response } from 'express';
import { MoreThan } from 'typeorm';
import { AppDataSource } from '../config';
import { VerifyToken, User } from '../entities';
import { TokenStatus, UserStatus } from '../enum';
import {
  AccessTokenPayload,
  ErrorCodeUtiles,
  ApiResponse,
  UUID_RE,
  resolveAccessTokenSession,
  ACCESS_TOKEN_REVOKED,
  verifyAuthentikJwt,
} from '../utils';

declare global {
  namespace Express {
    interface Request {
      auth?: AccessTokenPayload;
    }
  }
}

const UNAUTHORIZED = (res: Response) =>
  ApiResponse.failure(
    res,
    ErrorCodeUtiles.INVALID_TOKEN.message,
    ErrorCodeUtiles.INVALID_TOKEN.code,
    401,
  );

export async function requireAuthForSetup(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const auth = req.headers.authorization;
  const match = auth?.match(/^Bearer (.+)$/i);

  if (!match) {
    return ApiResponse.failure(
      res,
      'Missing bearer token',
      ErrorCodeUtiles.INVALID_TOKEN.code,
      401,
    );
  }

  const token = match[1];

  if (UUID_RE.test(token)) {
    try {
      const tokenRepo = AppDataSource.getRepository(VerifyToken);
      const session = await tokenRepo.findOne({
        where: { id: token, expiresAt: MoreThan(new Date()) },
        relations: { user: true },
      });

      if (!session?.user) {
        UNAUTHORIZED(res);
        return;
      }

      if (session.user.userStatus === UserStatus.SUSPENDED) {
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

  try {
    const payload = await verifyAuthentikJwt(token);
    const preferredUsername = payload.preferred_username as string | undefined;

    const boundSessionId = await resolveAccessTokenSession(token);
    if (boundSessionId === ACCESS_TOKEN_REVOKED) {
      UNAUTHORIZED(res);
      return;
    }
    if (boundSessionId) {
      const tokenRepo = AppDataSource.getRepository(VerifyToken);
      const session = await tokenRepo.findOne({
        where: { id: boundSessionId, expiresAt: MoreThan(new Date()) },
        relations: { user: true },
      });

      if (!session?.user || session.user.userStatus === UserStatus.SUSPENDED) {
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
      return;
    }

    if (!preferredUsername) {
      UNAUTHORIZED(res);
      return;
    }

    console.warn('[requireAuthForSetup] legacy unbound-token fallback taken', {
      path: req.path,
      hasBinding: false,
    });

    const phone = `+${preferredUsername}`;
    const userRepo = AppDataSource.getRepository(User);
    const user = await userRepo.findOne({ where: { phoneNumber: phone } });

    if (!user) {
      UNAUTHORIZED(res);
      return;
    }

    const tokenRepo = AppDataSource.getRepository(VerifyToken);
    const session = await tokenRepo.findOne({
      where: { userId: user.id, expiresAt: MoreThan(new Date()) },
      order: { updatedAt: 'DESC' },
    });

    if (!session) {
      UNAUTHORIZED(res);
      return;
    }

    req.auth = {
      sub: user.id,
      deviceId: session.deviceId,
      role: user.role,
      sessionId: session.id,
    };

    next();
  } catch (err) {
    console.error(
      '[requireAuthForSetup] JWT verification failed:',
      err instanceof Error ? err.message : err,
    );
    UNAUTHORIZED(res);
  }
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const auth = req.headers.authorization;
  const match = auth?.match(/^Bearer (.+)$/i);

  if (!match) {
    return ApiResponse.failure(
      res,
      'Missing bearer token',
      ErrorCodeUtiles.INVALID_TOKEN.code,
      401,
    );
  }

  const token = match[1];

  // Refresh token path: token is a session UUID
  if (UUID_RE.test(token)) {
    try {
      const tokenRepo = AppDataSource.getRepository(VerifyToken);
      const session = await tokenRepo.findOne({
        where: { id: token, status: TokenStatus.SUCCESS, expiresAt: MoreThan(new Date()) },
        relations: { user: true },
      });

      if (!session?.user) {
        UNAUTHORIZED(res);
        return;
      }

      if (session.user.userStatus === UserStatus.SUSPENDED) {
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
    const payload = await verifyAuthentikJwt(token);
    const preferredUsername = payload.preferred_username as string | undefined;

    const boundSessionId = await resolveAccessTokenSession(token);
    if (boundSessionId === ACCESS_TOKEN_REVOKED) {
      UNAUTHORIZED(res);
      return;
    }
    if (boundSessionId) {
      const tokenRepo = AppDataSource.getRepository(VerifyToken);
      const session = await tokenRepo.findOne({
        where: { id: boundSessionId, status: TokenStatus.SUCCESS, expiresAt: MoreThan(new Date()) },
        relations: { user: true },
      });

      if (!session?.user || session.user.userStatus === UserStatus.SUSPENDED) {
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
      return;
    }

    if (!preferredUsername) {
      UNAUTHORIZED(res);
      return;
    }

    console.warn('[requireAuth] legacy unbound-token fallback taken', {
      path: req.path,
      hasBinding: false,
    });

    const phone = `+${preferredUsername}`;
    const userRepo = AppDataSource.getRepository(User);
    const user = await userRepo.findOne({ where: { phoneNumber: phone } });

    if (!user) {
      UNAUTHORIZED(res);
      return;
    }

    const tokenRepo = AppDataSource.getRepository(VerifyToken);
    const session = await tokenRepo.findOne({
      where: { userId: user.id, status: TokenStatus.SUCCESS, expiresAt: MoreThan(new Date()) },
      order: { updatedAt: 'DESC' },
    });

    if (!session) {
      UNAUTHORIZED(res);
      return;
    }

    req.auth = {
      sub: user.id,
      deviceId: session.deviceId,
      role: user.role,
      sessionId: session.id,
    };

    next();
  } catch (err) {
    console.error(
      '[requireAuth] JWT verification failed:',
      err instanceof Error ? err.message : err,
    );
    UNAUTHORIZED(res);
  }
}

export async function requireAuthForVerifyToken(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const auth = req.headers.authorization;
  const match = auth?.match(/^Bearer (.+)$/i);

  if (!match) {
    return ApiResponse.failure(
      res,
      'Missing bearer token',
      ErrorCodeUtiles.INVALID_TOKEN.code,
      401,
    );
  }

  const token = match[1];

  // Refresh token path: token is a session UUID
  if (UUID_RE.test(token)) {
    try {
      const tokenRepo = AppDataSource.getRepository(VerifyToken);
      const session = await tokenRepo.findOne({
        where: { id: token, expiresAt: MoreThan(new Date()) },
        relations: { user: true },
      });

      if (!session?.user) {
        UNAUTHORIZED(res);
        return;
      }

      if (session.user.userStatus === UserStatus.SUSPENDED) {
        return ApiResponse.failure(
          res,
          'user not complete profile',
          'unauthorized',
          401,
        );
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
    const payload = await verifyAuthentikJwt(token);
    const preferredUsername = payload.preferred_username as string | undefined;

    const boundSessionId = await resolveAccessTokenSession(token);
    if (boundSessionId === ACCESS_TOKEN_REVOKED) {
      UNAUTHORIZED(res);
      return;
    }
    if (boundSessionId) {
      const tokenRepo = AppDataSource.getRepository(VerifyToken);
      const session = await tokenRepo.findOne({
        where: { id: boundSessionId, expiresAt: MoreThan(new Date()) },
        relations: { user: true },
      });

      if (!session?.user || session.user.userStatus === UserStatus.SUSPENDED) {
        return ApiResponse.failure(
          res,
          'user not complete profile',
          'unauthorized',
          401,
        );
      }

      req.auth = {
        sub: session.user.id,
        deviceId: session.deviceId,
        role: session.user.role,
        sessionId: session.id,
      };

      next();
      return;
    }

    if (!preferredUsername) {
      UNAUTHORIZED(res);
      return;
    }

    console.warn('[requireAuthForVerifyToken] legacy unbound-token fallback taken', {
      path: req.path,
      hasBinding: false,
    });

    const phone = `+${preferredUsername}`;
    const userRepo = AppDataSource.getRepository(User);
    const user = await userRepo.findOne({ where: { phoneNumber: phone } });

    if (!user) {
      UNAUTHORIZED(res);
      return;
    }

    const tokenRepo = AppDataSource.getRepository(VerifyToken);
    const session = await tokenRepo.findOne({
      where: { userId: user.id, expiresAt: MoreThan(new Date()) },
      order: { updatedAt: 'DESC' },
    });

    if (!session) {
      UNAUTHORIZED(res);
      return;
    }

    req.auth = {
      sub: user.id,
      deviceId: session.deviceId,
      role: user.role,
      sessionId: session.id,
    };

    next();
  } catch (err) {
    console.error(
      '[requireAuthForVerifyToken] JWT verification failed:',
      err instanceof Error ? err.message : err,
    );
    UNAUTHORIZED(res);
  }
}
