import { NextFunction, Request, Response } from 'express';
import { MoreThan } from 'typeorm';
import { AppDataSource } from '../config';
import { VerifyToken } from '../entities';
import { TokenStatus, UserStatus } from '../enum';
import { UserIdentityService, UserService } from '../services';
import {
  AccessTokenPayload,
  AuthError,
  ErrorCodeUtiles,
  ApiResponse,
  UUID_RE,
  resolveAccessTokenSession,
  ACCESS_TOKEN_REVOKED,
  assertAccessToken,
  describeToken,
  verifyAuthentikJwt,
} from '../utils';

declare global {
  namespace Express {
    interface Request {
      auth?: AccessTokenPayload;
    }
  }
}

/**
 * Customer authentication, as an OIDC resource server.
 *
 * Authentik issues the tokens and this API only validates them: signature
 * against the published JWKS, `iss`, `aud` and `exp` (all inside
 * verifyAuthentikJwt), then `sub` resolved to a local user, provisioned on
 * first sight. No handover call, no session row and no refresh token are needed
 * to reach a protected route — a bearer access token is the whole credential.
 *
 * Status codes are split the way the contract asks:
 *
 *  - **401** — the token is missing, malformed, unverifiable, expired, revoked,
 *    or is an id_token rather than an access token. Signing in again fixes it.
 *  - **403** — the token is sound and the caller is known, but the account may
 *    not do this: suspended, or short of onboarding on a route that requires
 *    it. Signing in again changes nothing.
 *
 * The opaque session-UUID bearer is still accepted, unchanged, on the routes
 * that historically took one (`/token/refresh`, `/logout`). That path is what
 * keeps already-installed app builds working through the rollout; nothing in
 * the customer flow mints a new one.
 */

const UNAUTHORIZED = (res: Response, message?: string) =>
  ApiResponse.failure(
    res,
    message ?? ErrorCodeUtiles.INVALID_TOKEN.message,
    ErrorCodeUtiles.INVALID_TOKEN.code,
    401,
  );

const FORBIDDEN = (res: Response, code: string, message: string) =>
  ApiResponse.failure(res, message, code, 403);

const identityService = new UserIdentityService();
const userService = new UserService();

interface AuthOptions {
  /**
   * Reject a caller who has not finished onboarding (profile + at least one
   * vehicle). Off for the setup routes, which exist precisely so that customer
   * can finish.
   */
  requireOnboarded: boolean;
  /** Tag for the rejection logs, so the call sites stay distinguishable. */
  tag: string;
}

function bearerFrom(req: Request): string | null {
  const match = req.headers.authorization?.match(/^Bearer (.+)$/i);
  return match ? match[1] : null;
}

/**
 * The legacy opaque-session path: the bearer is a `verify_token` row id.
 *
 * Deliberately unchanged from before the migration. `requireOnboarded` maps
 * onto the row's own status the way it always did, because for a session issued
 * by the OTP login that status *is* the onboarding state.
 */
async function authenticateSessionId(
  req: Request,
  res: Response,
  next: NextFunction,
  sessionId: string,
  opts: AuthOptions,
): Promise<void> {
  try {
    const session = await AppDataSource.getRepository(VerifyToken).findOne({
      where: {
        id: sessionId,
        ...(opts.requireOnboarded ? { status: TokenStatus.SUCCESS } : {}),
        expiresAt: MoreThan(new Date()),
      },
      relations: { user: true },
    });

    if (!session?.user) {
      UNAUTHORIZED(res);
      return;
    }

    if (session.user.userStatus === UserStatus.SUSPENDED) {
      FORBIDDEN(
        res,
        ErrorCodeUtiles.ACCOUNT_SUSPENDED.code,
        ErrorCodeUtiles.ACCOUNT_SUSPENDED.message,
      );
      return;
    }

    req.auth = {
      sub: session.user.id,
      deviceId: session.deviceId,
      role: session.user.role,
      sessionId: session.id,
    };

    next();
  } catch (err) {
    console.error(`[${opts.tag}] session lookup failed:`, err instanceof Error ? err.message : err);
    UNAUTHORIZED(res);
  }
}

/** The resource-server path: an Authentik access token, and nothing else. */
async function authenticateAccessToken(
  req: Request,
  res: Response,
  next: NextFunction,
  token: string,
  opts: AuthOptions,
): Promise<void> {
  let claims: Record<string, unknown>;

  try {
    claims = await verifyAuthentikJwt(token);
    // Signature, issuer, audience and expiry are settled above. This is the
    // separate question of whether the credential is the right *kind*.
    assertAccessToken(claims);
  } catch (err) {
    // The routing claims go with the reason: "jwt audience invalid" is not
    // diagnosable without knowing which client minted the token.
    console.warn(
      `[${opts.tag}] token rejected:`,
      err instanceof Error ? err.message : err,
      describeToken(token),
    );
    UNAUTHORIZED(res);
    return;
  }

  // Stateless verification alone would keep honouring a token whose session was
  // logged out, right up to its own exp. This only ever adds revocation; it is
  // never what grants access, so a lookup that cannot answer must not become a
  // rejection — a Redis outage would otherwise lock out every customer at once.
  // resolveAccessTokenSession already swallows its own failures; the catch is
  // here so that contract can change without taking authentication down with it.
  const binding = await resolveAccessTokenSession(token).catch((err) => {
    console.warn(
      `[${opts.tag}] revocation lookup unavailable, proceeding without it:`,
      err instanceof Error ? err.message : err,
    );
    return null;
  });
  if (binding === ACCESS_TOKEN_REVOKED) {
    UNAUTHORIZED(res);
    return;
  }

  try {
    const serviceCode = (req.headers['service-code'] as string | undefined)?.trim();
    const { user, created } = await identityService.resolveFromAccessToken(claims, { serviceCode });

    if (created) {
      console.log(`[${opts.tag}] provisioned local user for a new Authentik subject`, {
        userId: user.id,
      });
    }

    if (opts.requireOnboarded && !(await userService.isProfileAndVehicleVerified(user.id))) {
      FORBIDDEN(
        res,
        ErrorCodeUtiles.ONBOARDING_INCOMPLETE.code,
        ErrorCodeUtiles.ONBOARDING_INCOMPLETE.message,
      );
      return;
    }

    req.auth = {
      sub: user.id,
      role: user.role,
      // Present only for a caller that still has a session bound to this token.
      // Nothing downstream may depend on it: the point of the migration is that
      // the token alone is enough.
      sessionId: binding ?? undefined,
    };

    next();
  } catch (err) {
    if (err instanceof AuthError) {
      if (err.statusCode === 403) {
        FORBIDDEN(res, err.code, err.message);
        return;
      }
      UNAUTHORIZED(res, err.message);
      return;
    }

    console.error(
      `[${opts.tag}] identity resolution failed:`,
      err instanceof Error ? err.message : err,
    );
    UNAUTHORIZED(res);
  }
}

function authenticator(opts: AuthOptions) {
  return async function authenticate(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    const token = bearerFrom(req);

    if (!token) {
      return ApiResponse.failure(
        res,
        'Missing bearer token',
        ErrorCodeUtiles.INVALID_TOKEN.code,
        401,
      );
    }

    if (UUID_RE.test(token)) {
      return authenticateSessionId(req, res, next, token, opts);
    }

    return authenticateAccessToken(req, res, next, token, opts);
  };
}

/**
 * Protected routes a customer may reach while still onboarding: profile and
 * vehicle setup, plus the token housekeeping that keeps a half-finished signup
 * alive. A valid access token is enough.
 */
export const requireAuthForSetup = authenticator({
  requireOnboarded: false,
  tag: 'requireAuthForSetup',
});

/**
 * Routes that need a fully onboarded customer. The extra bar is authorization,
 * not authentication, so falling short of it answers 403.
 */
export const requireAuth = authenticator({
  requireOnboarded: true,
  tag: 'requireAuth',
});

/**
 * The gateway-facing `/verify-token` route. Same bar as the setup routes — it
 * exists to report on a token, so refusing an onboarding customer would defeat
 * the purpose — kept separate only for its own rejection logs.
 */
export const requireAuthForVerifyToken = authenticator({
  requireOnboarded: false,
  tag: 'requireAuthForVerifyToken',
});
