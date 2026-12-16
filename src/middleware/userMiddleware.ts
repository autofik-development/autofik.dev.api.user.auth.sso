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
  getJwtExpiredDetails,
  traceLogFields,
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

function routeLabel(req: Request): string {
  const pattern = req.route?.path;
  return typeof pattern === 'string'
    ? `${req.baseUrl ?? ''}${pattern}`
    : req.baseUrl || req.path || 'unknown';
}

function logAuthRejection(logTag: string, req: Request, reason: string): void {
  console.warn(`${logTag} rejected`, {
    reason,
    method: req.method,
    route: routeLabel(req),
    ...traceLogFields(),
  });
}

function attachAuth(req: Request, user: User, sessionId: string, deviceId: string): void {
  req.auth = {
    sub: user.id,
    deviceId,
    role: user.role,
    sessionId,
  };
  req.authUser = user;
}

interface AuthGuardOptions {
  logTag: string;
  requireSuccess: boolean;
  onSuspended: (res: Response) => void;
}

function createAuthMiddleware({ logTag, requireSuccess, onSuspended }: AuthGuardOptions) {
  const statusFilter: Pick<FindOptionsWhere<VerifyToken>, 'status'> = requireSuccess
    ? { status: TokenStatus.SUCCESS }
    : {};

  return async function authMiddleware(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    const auth = req.headers.authorization;
    const match = auth?.match(/^Bearer (.+)$/i);

    if (!match) {
      logAuthRejection(logTag, req, 'missing_bearer_token');
      return ApiResponse.failure(
        res,
        'Missing bearer token',
        ErrorCodeUtiles.INVALID_TOKEN.code,
        401,
      );
    }

    const token = match[1];

    // Refresh/session token path: token is a session UUID
    if (UUID_RE.test(token)) {
      try {
        const session = await findSessionWithUser({
          id: token,
          ...statusFilter,
          isLogout: false,
          expiresAt: MoreThan(new Date()),
        });

        if (!session?.user) {
          logAuthRejection(logTag, req, 'uuid_session_invalid');
          UNAUTHORIZED(res);
          return;
        }

        if (session.user.userStatus === UserStatus.SUSPENDED) {
          logAuthRejection(logTag, req, 'user_suspended');
          onSuspended(res);
          return;
        }

        attachAuth(req, session.user, session.id, session.deviceId);
        next();
      } catch {
        logAuthRejection(logTag, req, 'uuid_lookup_error');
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
        logAuthRejection(logTag, req, 'access_token_revoked');
        UNAUTHORIZED(res);
        return;
      }

      if (boundSessionId) {
        const session = await findSessionWithUser({
          id: boundSessionId,
          ...statusFilter,
          isLogout: false,
          expiresAt: MoreThan(new Date()),
        });

        if (!session?.user) {
          logAuthRejection(logTag, req, 'bound_session_invalid');
          UNAUTHORIZED(res);
          return;
        }

        if (session.user.userStatus === UserStatus.SUSPENDED) {
          logAuthRejection(logTag, req, 'user_suspended');
          onSuspended(res);
          return;
        }

        attachAuth(req, session.user, session.id, session.deviceId);
        next();
        return;
      }

      if (!preferredUsername) {
        logAuthRejection(logTag, req, 'unbound_token_missing_username');
        UNAUTHORIZED(res);
        return;
      }

      console.warn(`${logTag} legacy unbound-token fallback taken`, {
        path: req.path,
        hasBinding: false,
      });

      const phone = `+${preferredUsername}`;
      const userRepo = AppDataSource.getRepository(User);
      const user = await userRepo.findOne({ where: { phoneNumber: phone } });

      if (!user) {
        logAuthRejection(logTag, req, 'legacy_user_not_found');
        UNAUTHORIZED(res);
        return;
      }

      if (user.userStatus === UserStatus.SUSPENDED) {
        logAuthRejection(logTag, req, 'user_suspended');
        onSuspended(res);
        return;
      }

      const tokenRepo = AppDataSource.getRepository(VerifyToken);
      const session = await tokenRepo.findOne({
        where: {
          userId: user.id,
          ...statusFilter,
          isLogout: false,
          expiresAt: MoreThan(new Date()),
        },
        order: { updatedAt: 'DESC' },
      });

      if (!session) {
        logAuthRejection(logTag, req, 'legacy_session_not_found');
        UNAUTHORIZED(res);
        return;
      }

      attachAuth(req, user, session.id, session.deviceId);
      next();
    } catch (err) {
      const expired = getJwtExpiredDetails(err);
      if (expired) {
        console.error(`${logTag} JWT verification failed: "exp" claim timestamp check failed`, {
          ...expired,
          ...traceLogFields(),
        });
      } else {
        console.error(
          `${logTag} JWT verification failed:`,
          err instanceof Error ? err.message : err,
          traceLogFields(),
        );
      }
      rejectAuth(res, err);
    }
  };
}

export const requireAuthForSetup = createAuthMiddleware({
  logTag: '[requireAuthForSetup]',
  requireSuccess: false,
  onSuspended: UNAUTHORIZED,
});

export const requireAuth = createAuthMiddleware({
  logTag: '[requireAuth]',
  requireSuccess: true,
  onSuspended: UNAUTHORIZED,
});

export const requireAuthForVerifyToken = createAuthMiddleware({
  logTag: '[requireAuthForVerifyToken]',
  requireSuccess: false,
  onSuspended: (res) => ApiResponse.failure(res, 'user not complete profile', 'unauthorized', 401),
});
