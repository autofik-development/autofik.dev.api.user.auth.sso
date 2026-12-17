export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Letters (any language), spaces, apostrophes, dots and hyphens only — no digits.
export const NAME_RE = /^[\p{L}\p{M}\s'.-]+$/u;

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class AuthError extends Error {
  constructor(
    public code: string,
    public statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

export const ErrorCodeUtiles = {
  INVALID_CREDENTIALS: {
    code: 'INVALID_CREDENTIALS',
    statusCode: 401,
    message: 'Invalid username or password',
  },
  USER_NOT_FOUND: {
    code: 'USER_NOT_FOUND',
    statusCode: 404,
    message: 'User not found',
  },
  USER_ALREADY_EXISTS: {
    code: 'USER_ALREADY_EXISTS',
    statusCode: 409,
    message: 'User already exists',
  },
  INVALID_TOKEN: {
    code: 'INVALID_TOKEN',
    statusCode: 401,
    message: 'Invalid or expired token',
  },
  TOKEN_EXPIRED: {
    code: 'TOKEN_EXPIRED',
    statusCode: 401,
    message: 'Token has expired',
  },
  AUTHENTIK_CONNECTION_ERROR: {
    code: 'AUTHENTIK_CONNECTION_ERROR',
    statusCode: 503,
    message: 'Failed to connect to Authentik server',
  },
  // The token was valid but its session could not be read: Postgres failed,
  // or Redis could not say whether the token is still bound to a session.
  // 503, not 401: the token may be fine, and a client that sees 401 logs the
  // user out. The billing gateways answer 503 for any 5xx from SSO.
  SESSION_STORE_UNAVAILABLE: {
    code: 'SESSION_STORE_UNAVAILABLE',
    statusCode: 503,
    message: 'Unable to verify session, please try again',
  },
  VEHICLE_NOT_FOUND: {
    code: 'VEHICLE_NOT_FOUND',
    statusCode: 404,
    message: 'Vehicle not found',
  },
  VEHICLE_FORBIDDEN: {
    code: 'VEHICLE_FORBIDDEN',
    statusCode: 403,
    message: 'Access denied',
  },
  SMS_GATEWAY_ERROR: {
    code: 'SMS_GATEWAY_ERROR',
    statusCode: 502,
    message: 'Failed to send SMS verification code',
  },
  TELEGRAM_GATEWAY_ERROR: {
    code: 'TELEGRAM_GATEWAY_ERROR',
    statusCode: 502,
    message: 'Failed to reach the Telegram gateway',
  },
  INVALID_SERVICE_CODE: {
    code: 'INVALID_SERVICE_CODE',
    statusCode: 400,
    message: 'Invalid service code',
  },
  // The caller's session is live but not verified yet. 403, not 401: a client
  // that sees 401 logs the user out, which cannot help them finish onboarding.
  // The billing gateways map both codes to 403 PERMISSION_DENIED.
  OTP_NOT_VERIFIED: {
    code: 'OTP_NOT_VERIFIED',
    statusCode: 403,
    message: 'OTP not verified',
  },
  PROFILE_NOT_VERIFIED: {
    code: 'PROFILE_NOT_VERIFIED',
    statusCode: 403,
    message: 'user not complete profile',
  },
};
