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

    // Tokens issued by this backend are bound to the exact session that minted
    // them. A bound token dies with its session (logout) or when superseded by
    // rotation — signature validity alone is not enough. This path needs no
    // claims beyond a valid signature, so it keeps working if the
    // preferred_username claim is stripped from tokens at Authentik.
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

    // Legacy fallback for tokens without a binding (issued before this
    // mechanism existed, or Redis unavailable at issue time). This path is the
    // only one that needs the preferred_username claim.
    //
    // SECURITY: this authorizes against the user's most recently updated
    // session, which may belong to a different device than the token was issued
    // for, and it bypasses the revocation sentinel entirely — a token whose
    // sentinel has expired lands here. It currently fails closed only because
    // clientTokenScope() strips the `profile` scope, so preferred_username is
    // absent; an Authentik property mapping could reintroduce the claim and
    // silently re-open the path. Logged so its real usage is visible before
    // anyone decides to delete it.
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
