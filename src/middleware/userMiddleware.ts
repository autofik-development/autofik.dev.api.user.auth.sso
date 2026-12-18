import { NextFunction, Request, Response } from 'express';
import { FindOptionsWhere, MoreThan } from 'typeorm';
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
  isAuthKeysUnavailable,
  describeJwtClaimFailure,
} from '../utils';

declare global {
  namespace Express {
    interface Request {
      auth?: AccessTokenPayload;
      // The user row loaded here to authenticate the request. The gateway calls
      // verify-token and profile on every request, so controllers reuse it
      // instead of fetching the same row again over the database round trip.
      authUser?: User;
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

// Authentik unreachable is not the caller's fault: answer 503 so the gateway
// may retry, and keep 401 for tokens that are genuinely bad (never retry those).
const rejectAuth = (res: Response, err: unknown) =>
  isAuthKeysUnavailable(err)
    ? ApiResponse.failure(
        res,
        ErrorCodeUtiles.AUTHENTIK_CONNECTION_ERROR.message,
        ErrorCodeUtiles.AUTHENTIK_CONNECTION_ERROR.code,
        ErrorCodeUtiles.AUTHENTIK_CONNECTION_ERROR.statusCode,
      )
    : UNAUTHORIZED(res);

// Keeps the existing log line and, when the token failed on a claim, adds
// what the token carried (its iss, aud or exp) so the cause can be traced.
function logJwtFailure(tag: string, err: unknown): void {
  const message = err instanceof Error ? err.message : err;
  const details = describeJwtClaimFailure(err);
  if (details) {
    console.error(`[${tag}] JWT verification failed:`, message, details);
  } else {
    console.error(`[${tag}] JWT verification failed:`, message);
  }
}

// Verifies the Authentik access token itself: signature, issuer, audience,
// expiry. A token that fails is the caller's problem (401), except Authentik's
// signing keys being unreachable (503). Undefined once the failure has been
// answered.
async function verifiedJwtPayload(
  tag: string,
  token: string,
  res: Response,
): Promise<Record<string, unknown> | undefined> {
  try {
    return await verifyAuthentikJwt(token);
  } catch (err) {
    logJwtFailure(tag, err);
    rejectAuth(res, err);
    return undefined;
  }
}

// The caller's session could not be read - Postgres failed, or Redis could
// not say whether the token is still bound to a session - so whether they are
// still logged in is unknown. 503, so the gateways and the app retry instead
// of logging the user out: a 401 here turned every database or Redis hiccup
// (a cold start, a failover) into "log in again". The log line names the
// cause, never the token.
function rejectSessionLookup(res: Response, tag: string, err: unknown): void {
  console.error(`[${tag}] session lookup failed:`, err instanceof Error ? err.message : err);
  const { message, code, statusCode } = ErrorCodeUtiles.SESSION_STORE_UNAVAILABLE;
  ApiResponse.failure(res, message, code, statusCode);
}

// Loads a session together with its user. Deliberately find(), not
// findOne(): findOne() adds LIMIT 1, and TypeORM runs any LIMIT-plus-join query
// as two sequential queries (distinct ids first, then the rows). Every caller
// matches on the primary key through a many-to-one join, so at most one row
// comes back, and find() returns it in one database round trip instead of two.
async function findSessionWithUser(
  where: FindOptionsWhere<VerifyToken>,
): Promise<VerifyToken | undefined> {
  const [session] = await AppDataSource.getRepository(VerifyToken).find({
    where,
    relations: { user: true },
  });
  return session;
}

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
      const session = await findSessionWithUser({ id: token, expiresAt: MoreThan(new Date()) });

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
      req.authUser = session.user;

      next();
    } catch (err) {
      rejectSessionLookup(res, 'requireAuthForSetup', err);
    }
    return;
  }

  const payload = await verifiedJwtPayload('requireAuthForSetup', token, res);
  if (!payload) return;
  const preferredUsername = payload.preferred_username as string | undefined;

  // The token itself is valid from here on: failing to read its session is
  // not the caller's fault (see rejectSessionLookup).
  try {
    const boundSessionId = await resolveAccessTokenSession(token);
    if (boundSessionId === ACCESS_TOKEN_REVOKED) {
      UNAUTHORIZED(res);
      return;
    }
    if (boundSessionId) {
      const session = await findSessionWithUser({
        id: boundSessionId,
        expiresAt: MoreThan(new Date()),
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
      req.authUser = session.user;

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

    // Never a logged-out session, in any of the three guards. Logout keeps the
    // row and its expiresAt, so the newest row can be another device's
    // logged-out session, which would then stand in for this token. requireAuth
    // also asks for status SUCCESS, which logout clears, but a profile or
    // vehicle update recomputes a session's status without looking at the flag.
    const tokenRepo = AppDataSource.getRepository(VerifyToken);
    const session = await tokenRepo.findOne({
      where: { userId: user.id, isLogout: false, expiresAt: MoreThan(new Date()) },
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
    req.authUser = user;

    next();
  } catch (err) {
    rejectSessionLookup(res, 'requireAuthForSetup', err);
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
      const session = await findSessionWithUser({
        id: token,
        status: TokenStatus.SUCCESS,
        expiresAt: MoreThan(new Date()),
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
      req.authUser = session.user;

      next();
    } catch (err) {
      rejectSessionLookup(res, 'requireAuth', err);
    }
    return;
  }

  // Access token path: Authentik JWT verified via JWKS
  const payload = await verifiedJwtPayload('requireAuth', token, res);
  if (!payload) return;
  const preferredUsername = payload.preferred_username as string | undefined;

  // The token itself is valid from here on: failing to read its session is
  // not the caller's fault (see rejectSessionLookup).
  try {
    const boundSessionId = await resolveAccessTokenSession(token);
    if (boundSessionId === ACCESS_TOKEN_REVOKED) {
      UNAUTHORIZED(res);
      return;
    }
    if (boundSessionId) {
      const session = await findSessionWithUser({
        id: boundSessionId,
        status: TokenStatus.SUCCESS,
        expiresAt: MoreThan(new Date()),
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
      req.authUser = session.user;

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

    // Never a logged-out session (see requireAuthForSetup).
    const tokenRepo = AppDataSource.getRepository(VerifyToken);
    const session = await tokenRepo.findOne({
      where: {
        userId: user.id,
        status: TokenStatus.SUCCESS,
        isLogout: false,
        expiresAt: MoreThan(new Date()),
      },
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
    req.authUser = user;

    next();
  } catch (err) {
    rejectSessionLookup(res, 'requireAuth', err);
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
      const session = await findSessionWithUser({ id: token, expiresAt: MoreThan(new Date()) });

      if (!session?.user) {
        UNAUTHORIZED(res);
        return;
      }

      if (session.user.userStatus === UserStatus.SUSPENDED) {
        return ApiResponse.failure(res, 'user not complete profile', 'unauthorized', 401);
      }

      req.auth = {
        sub: session.user.id,
        deviceId: session.deviceId,
        role: session.user.role,
        sessionId: session.id,
      };
      req.authUser = session.user;

      next();
    } catch (err) {
      rejectSessionLookup(res, 'requireAuthForVerifyToken', err);
    }
    return;
  }

  // Access token path: Authentik JWT verified via JWKS
  const payload = await verifiedJwtPayload('requireAuthForVerifyToken', token, res);
  if (!payload) return;
  const preferredUsername = payload.preferred_username as string | undefined;

  // The token itself is valid from here on: failing to read its session is
  // not the caller's fault (see rejectSessionLookup).
  try {
    const boundSessionId = await resolveAccessTokenSession(token);
    if (boundSessionId === ACCESS_TOKEN_REVOKED) {
      UNAUTHORIZED(res);
      return;
    }
    if (boundSessionId) {
      const session = await findSessionWithUser({
        id: boundSessionId,
        expiresAt: MoreThan(new Date()),
      });

      if (!session?.user || session.user.userStatus === UserStatus.SUSPENDED) {
        return ApiResponse.failure(res, 'user not complete profile', 'unauthorized', 401);
      }

      req.auth = {
        sub: session.user.id,
        deviceId: session.deviceId,
        role: session.user.role,
        sessionId: session.id,
      };
      req.authUser = session.user;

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

    // Never a logged-out session (see requireAuthForSetup).
    const tokenRepo = AppDataSource.getRepository(VerifyToken);
    const session = await tokenRepo.findOne({
      where: { userId: user.id, isLogout: false, expiresAt: MoreThan(new Date()) },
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
    req.authUser = user;

    next();
  } catch (err) {
    rejectSessionLookup(res, 'requireAuthForVerifyToken', err);
  }
}
