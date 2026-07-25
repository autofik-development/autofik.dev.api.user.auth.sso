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

const INCOMPLETE_PROFILE = (res: Response) =>
  ApiResponse.failure(
    res,
    'user not complete profile',
    'unauthorized',
    401,
  );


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

      if (!session.otpVerify || !session.profileVerify) {
        INCOMPLETE_PROFILE(res);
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

      if (!session.otpVerify || !session.profileVerify) {
        INCOMPLETE_PROFILE(res);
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
      where: { userId: user.id, status: TokenStatus.SUCCESS, expiresAt: MoreThan(new Date()) },
      order: { updatedAt: 'DESC' },
    });

    if (!session) {
      UNAUTHORIZED(res);
      return;
    }

    if (!session.otpVerify || !session.profileVerify) {
      INCOMPLETE_PROFILE(res);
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
