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
  traceLogFields,
} from '../utils';
import { routeOf } from './errorMiddleware';

// Which check refused the request. requestLogger puts it on the request's
// log line, which otherwise says only "401". Never anything the token carried.
export type AuthRejectReason =
  | 'missing_bearer_token'
  // The Authentik JWT itself: expired, wrong iss/aud (or another claim), or
  // anything else jose rejects (bad signature, malformed token).
  | 'jwt_expired'
  | 'jwt_claim_invalid'
  | 'jwt_invalid'
  // Redis marks the token revoked: a refresh or re-login superseded it, or its
  // session logged out.
  | 'token_revoked'
  // A session UUID sent as the bearer token names no live session (unknown,
  // expired, or for requireAuth not SUCCESS).
  | 'session_not_found'
  // The session the JWT is bound to in Redis is gone, expired, or (for
  // requireAuth) not SUCCESS.
  | 'bound_session_not_found'
  | 'user_suspended'
  // JWT with no Redis binding, so the legacy phone-number lookup runs:
  | 'no_username_claim'
  | 'legacy_user_not_found'
  | 'legacy_session_not_found'
  // 503s: not the caller's fault, retried by the gateways and the app.
  | 'auth_keys_unavailable'
  | 'session_store_unavailable';

declare global {
  namespace Express {
    interface Request {
      auth?: AccessTokenPayload;
      // The user row loaded here to authenticate the request. The gateway calls
      // verify-token and profile on every request, so controllers reuse it
      // instead of fetching the same row again over the database round trip.
      authUser?: User;
      // Set when one of the guards below refuses the request.
      authRejectReason?: AuthRejectReason;
    }
  }
}

const { INVALID_TOKEN } = ErrorCodeUtiles;

// Answers 401 and notes why on the request. Most refusals log nothing else, so
// the reason on the request's log line is the only record of the cause.
function unauthorized(
  req: Request,
  res: Response,
  reason: AuthRejectReason,
  message: string = INVALID_TOKEN.message,
  code: string = INVALID_TOKEN.code,
): void {
  req.authRejectReason = reason;
  ApiResponse.failure(res, message, code, 401);
}

// A log line's trailing fields with the request's trace_id/span_id added, so
// the line joins its trace and its [request] line. Nothing at all when there
// is nothing to add, keeping the line as it was outside a traced request.
function withTrace(fields?: Record<string, unknown>): Record<string, unknown>[] {
  const all = { ...fields, ...traceLogFields() };
  return Object.keys(all).length ? [all] : [];
}

function jwtRejectReason(err: unknown): AuthRejectReason {
  if (isAuthKeysUnavailable(err)) return 'auth_keys_unavailable';
  const claim = describeJwtClaimFailure(err)?.claim;
  if (claim === 'exp') return 'jwt_expired';
  return claim ? 'jwt_claim_invalid' : 'jwt_invalid';
}

// Authentik unreachable is not the caller's fault: answer 503 so the gateway
// may retry, and keep 401 for tokens that are genuinely bad (never retry those).
function rejectAuth(req: Request, res: Response, err: unknown): void {
  const reason = jwtRejectReason(err);
  if (reason === 'auth_keys_unavailable') {
    req.authRejectReason = reason;
    const { message, code, statusCode } = ErrorCodeUtiles.AUTHENTIK_CONNECTION_ERROR;
    ApiResponse.failure(res, message, code, statusCode);
    return;
  }
  unauthorized(req, res, reason);
}

// "12h 3m 36s" for 43416: how stale an old token was, readable at a glance.
function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const parts: Array<[number, string]> = [
    [Math.floor(s / 86400), 'd'],
    [Math.floor((s % 86400) / 3600), 'h'],
    [Math.floor((s % 3600) / 60), 'm'],
    [s % 60, 's'],
  ];
  const shown = parts.filter(([n]) => n > 0).map(([n, unit]) => `${n}${unit}`);
  return shown.length ? shown.join(' ') : '0s';
}

function isoFromSeconds(value: unknown): string | undefined {
  return typeof value === 'number' ? new Date(value * 1000).toISOString() : undefined;
}

// The caller - the mobile app, directly or through a gateway - sent an access
// token it should already have replaced: one past its exp (it should have
// refreshed first), or one a refresh, re-login or logout has revoked. Expected:
// the app refreshes on the 401 and retries, so a warning, not an error. Says
// which endpoint and how old the token was; never the token or whose it is.
function logOldAccessToken(
  tag: string,
  req: Request,
  reason: AuthRejectReason,
  fields: Record<string, unknown>,
): void {
  const defined = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  console.warn(`[${tag}] old access token rejected`, {
    reason,
    route: routeOf(req),
    ...defined,
    ...traceLogFields(),
  });
}

// An expired token gets the old-token line above. Any other failure keeps the
// "JWT verification failed" error line, led by the same reason the request's
// [request] line carries and, for a failed claim, what the token carried (its
// iss or aud) so the cause can be traced.
function logJwtFailure(tag: string, req: Request, err: unknown): void {
  const reason = jwtRejectReason(err);
  const details = describeJwtClaimFailure(err);
  if (reason === 'jwt_expired') {
    const ago = details?.expiredSecondsAgo;
    logOldAccessToken(tag, req, reason, {
      expiredAt: details?.expiredAt,
      rejectedAt: details?.rejectedAt,
      expiredSecondsAgo: ago,
      expiredAgo: typeof ago === 'number' ? formatDuration(ago) : undefined,
    });
    return;
  }
  const message = err instanceof Error ? err.message : err;
  console.error(`[${tag}] JWT verification failed:`, message, {
    reason,
    ...details,
    ...traceLogFields(),
  });
}

// A token Redis marks revoked: superseded by a refresh or re-login, or its
// session logged out. Its own iat/exp show it was otherwise still valid.
function rejectRevokedToken(
  tag: string,
  req: Request,
  res: Response,
  payload: Record<string, unknown>,
): void {
  logOldAccessToken(tag, req, 'token_revoked', {
    issuedAt: isoFromSeconds(payload.iat),
    expiresAt: isoFromSeconds(payload.exp),
  });
  unauthorized(req, res, 'token_revoked');
}

// Verifies the Authentik access token itself: signature, issuer, audience,
// expiry. A token that fails is the caller's problem (401), except Authentik's
// signing keys being unreachable (503). Undefined once the failure has been
// answered.
async function verifiedJwtPayload(
  tag: string,
  token: string,
  req: Request,
  res: Response,
): Promise<Record<string, unknown> | undefined> {
  try {
    return await verifyAuthentikJwt(token);
  } catch (err) {
    logJwtFailure(tag, req, err);
    rejectAuth(req, res, err);
    return undefined;
  }
}

// The caller's session could not be read - Postgres failed, or Redis could
// not say whether the token is still bound to a session - so whether they are
// still logged in is unknown. 503, so the gateways and the app retry instead
// of logging the user out: a 401 here turned every database or Redis hiccup
// (a cold start, a failover) into "log in again". The log line names the
// cause, never the token.
function rejectSessionLookup(req: Request, res: Response, tag: string, err: unknown): void {
  console.error(
    `[${tag}] session lookup failed:`,
    err instanceof Error ? err.message : err,
    ...withTrace(),
  );
  req.authRejectReason = 'session_store_unavailable';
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
    return unauthorized(req, res, 'missing_bearer_token', 'Missing bearer token');
  }

  const token = match[1];

  if (UUID_RE.test(token)) {
    try {
      const session = await findSessionWithUser({ id: token, expiresAt: MoreThan(new Date()) });

      if (!session?.user) {
        unauthorized(req, res, 'session_not_found');
        return;
      }

      if (session.user.userStatus === UserStatus.SUSPENDED) {
        unauthorized(req, res, 'user_suspended');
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
      rejectSessionLookup(req, res, 'requireAuthForSetup', err);
    }
    return;
  }

  const payload = await verifiedJwtPayload('requireAuthForSetup', token, req, res);
  if (!payload) return;
  const preferredUsername = payload.preferred_username as string | undefined;

  // The token itself is valid from here on: failing to read its session is
  // not the caller's fault (see rejectSessionLookup).
  try {
    const boundSessionId = await resolveAccessTokenSession(token);
    if (boundSessionId === ACCESS_TOKEN_REVOKED) {
      rejectRevokedToken('requireAuthForSetup', req, res, payload);
      return;
    }
    if (boundSessionId) {
      const session = await findSessionWithUser({
        id: boundSessionId,
        expiresAt: MoreThan(new Date()),
      });

      if (!session?.user) {
        unauthorized(req, res, 'bound_session_not_found');
        return;
      }

      if (session.user.userStatus === UserStatus.SUSPENDED) {
        unauthorized(req, res, 'user_suspended');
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
      unauthorized(req, res, 'no_username_claim');
      return;
    }

    console.warn('[requireAuthForSetup] legacy unbound-token fallback taken', {
      path: req.path,
      hasBinding: false,
      ...traceLogFields(),
    });

    const phone = `+${preferredUsername}`;
    const userRepo = AppDataSource.getRepository(User);
    const user = await userRepo.findOne({ where: { phoneNumber: phone } });

    if (!user) {
      unauthorized(req, res, 'legacy_user_not_found');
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
      unauthorized(req, res, 'legacy_session_not_found');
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
    rejectSessionLookup(req, res, 'requireAuthForSetup', err);
  }
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const auth = req.headers.authorization;
  const match = auth?.match(/^Bearer (.+)$/i);

  if (!match) {
    return unauthorized(req, res, 'missing_bearer_token', 'Missing bearer token');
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
        unauthorized(req, res, 'session_not_found');
        return;
      }

      if (session.user.userStatus === UserStatus.SUSPENDED) {
        unauthorized(req, res, 'user_suspended');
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
      rejectSessionLookup(req, res, 'requireAuth', err);
    }
    return;
  }

  // Access token path: Authentik JWT verified via JWKS
  const payload = await verifiedJwtPayload('requireAuth', token, req, res);
  if (!payload) return;
  const preferredUsername = payload.preferred_username as string | undefined;

  // The token itself is valid from here on: failing to read its session is
  // not the caller's fault (see rejectSessionLookup).
  try {
    const boundSessionId = await resolveAccessTokenSession(token);
    if (boundSessionId === ACCESS_TOKEN_REVOKED) {
      rejectRevokedToken('requireAuth', req, res, payload);
      return;
    }
    if (boundSessionId) {
      const session = await findSessionWithUser({
        id: boundSessionId,
        status: TokenStatus.SUCCESS,
        expiresAt: MoreThan(new Date()),
      });

      if (!session?.user) {
        unauthorized(req, res, 'bound_session_not_found');
        return;
      }

      if (session.user.userStatus === UserStatus.SUSPENDED) {
        unauthorized(req, res, 'user_suspended');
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
      unauthorized(req, res, 'no_username_claim');
      return;
    }

    console.warn('[requireAuth] legacy unbound-token fallback taken', {
      path: req.path,
      hasBinding: false,
      ...traceLogFields(),
    });

    const phone = `+${preferredUsername}`;
    const userRepo = AppDataSource.getRepository(User);
    const user = await userRepo.findOne({ where: { phoneNumber: phone } });

    if (!user) {
      unauthorized(req, res, 'legacy_user_not_found');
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
      unauthorized(req, res, 'legacy_session_not_found');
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
    rejectSessionLookup(req, res, 'requireAuth', err);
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
    return unauthorized(req, res, 'missing_bearer_token', 'Missing bearer token');
  }

  const token = match[1];

  // Refresh token path: token is a session UUID
  if (UUID_RE.test(token)) {
    try {
      const session = await findSessionWithUser({ id: token, expiresAt: MoreThan(new Date()) });

      if (!session?.user) {
        unauthorized(req, res, 'session_not_found');
        return;
      }

      if (session.user.userStatus === UserStatus.SUSPENDED) {
        return unauthorized(
          req,
          res,
          'user_suspended',
          'user not complete profile',
          'unauthorized',
        );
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
      rejectSessionLookup(req, res, 'requireAuthForVerifyToken', err);
    }
    return;
  }

  // Access token path: Authentik JWT verified via JWKS
  const payload = await verifiedJwtPayload('requireAuthForVerifyToken', token, req, res);
  if (!payload) return;
  const preferredUsername = payload.preferred_username as string | undefined;

  // The token itself is valid from here on: failing to read its session is
  // not the caller's fault (see rejectSessionLookup).
  try {
    const boundSessionId = await resolveAccessTokenSession(token);
    if (boundSessionId === ACCESS_TOKEN_REVOKED) {
      rejectRevokedToken('requireAuthForVerifyToken', req, res, payload);
      return;
    }
    if (boundSessionId) {
      const session = await findSessionWithUser({
        id: boundSessionId,
        expiresAt: MoreThan(new Date()),
      });

      // Both answer "user not complete profile", as before; only the logged
      // reason tells them apart.
      if (!session?.user) {
        return unauthorized(
          req,
          res,
          'bound_session_not_found',
          'user not complete profile',
          'unauthorized',
        );
      }

      if (session.user.userStatus === UserStatus.SUSPENDED) {
        return unauthorized(
          req,
          res,
          'user_suspended',
          'user not complete profile',
          'unauthorized',
        );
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
      unauthorized(req, res, 'no_username_claim');
      return;
    }

    console.warn('[requireAuthForVerifyToken] legacy unbound-token fallback taken', {
      path: req.path,
      hasBinding: false,
      ...traceLogFields(),
    });

    const phone = `+${preferredUsername}`;
    const userRepo = AppDataSource.getRepository(User);
    const user = await userRepo.findOne({ where: { phoneNumber: phone } });

    if (!user) {
      unauthorized(req, res, 'legacy_user_not_found');
      return;
    }

    // Never a logged-out session (see requireAuthForSetup).
    const tokenRepo = AppDataSource.getRepository(VerifyToken);
    const session = await tokenRepo.findOne({
      where: { userId: user.id, isLogout: false, expiresAt: MoreThan(new Date()) },
      order: { updatedAt: 'DESC' },
    });

    if (!session) {
      unauthorized(req, res, 'legacy_session_not_found');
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
    rejectSessionLookup(req, res, 'requireAuthForVerifyToken', err);
  }
}
