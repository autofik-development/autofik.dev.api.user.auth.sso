import { Request, Response } from 'express';
import { UserGender } from '../../entities/userProfile';
import { OtpService } from '../../services/userOtpService';
import { SessionService } from '../../services/sessionService';
import { UserAuthService } from '../../services/userAuthService';
import { UserService } from '../../services/userService';
import { AuthError, AuthErrors } from '../../utils/errorsUtiles';

const authService = new UserAuthService();
const otpService = new OtpService();
const userService = new UserService();
const sessionService = new SessionService();

function getClientInfo(req: Request) {
  return {
    ipAddress: req.ip || (req.headers['x-forwarded-for'] as string) || undefined,
    userAgent: req.get('user-agent') || undefined,
  };
}

function handleError(res: Response, err: unknown) {
  if (err instanceof AuthError) {
    return res.status(err.statusCode).json({ error: err.message, code: err.code });
  }
  console.error(err);
  return res
    .status(500)
    .json({ error: err instanceof Error ? err.message : 'Internal server error' });
}

/**
 * Sends a Telegram Gateway verification code to the given phone number.
 */
export async function requestTelegramOtp(req: Request, res: Response) {
  try {
    const { phone } = req.body || {};
    if (!phone) {
      return res.status(400).json({ error: 'phone is required' });
    }

    const result = await authService.requestOtp(String(phone));
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
}

export const requestOtp = requestTelegramOtp;

/**
 * Forces OTP delivery via Plasgate SMS, skipping the Telegram check.
 * Use this endpoint to test the SMS gateway directly.
 */
export async function requestSmsOtp(req: Request, res: Response) {
  try {
    const { phone } = req.body || {};
    if (!phone) {
      return res.status(400).json({ error: 'phone is required' });
    }

    const result = await authService.requestSmsOtp(String(phone));
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
}

/**
 * Verifies a Plasgate SMS OTP and logs the user in (no requestId needed).
 */
export async function verifySmsOtp(req: Request, res: Response) {
  try {
    const { phone, code, deviceId } = req.body || {};
    if (!phone || !code) {
      return res.status(400).json({ error: 'phone and code are required' });
    }

    const { ipAddress, userAgent } = getClientInfo(req);
    const result = await authService.verifySmsOtp({
      phone: String(phone),
      code: String(code),
      clientDeviceId: deviceId ? String(deviceId) : undefined,
      ipAddress,
      userAgent,
    });

    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
}

/**
 * Verifies a Telegram Gateway OTP code and logs the user in (registering a
 * new user/device on first login).
 */
export async function verifyTelegramOtp(req: Request, res: Response) {
  try {
    const { phone, code, requestId, deviceId } = req.body || {};
    if (!phone || !code || !requestId) {
      return res.status(400).json({ error: 'phone, code, and requestId are required' });
    }

    const { ipAddress, userAgent } = getClientInfo(req);
    const result = await authService.verifyOtp({
      phone: String(phone),
      code: String(code),
      requestId: String(requestId),
      clientDeviceId: deviceId ? String(deviceId) : undefined,
      ipAddress,
      userAgent,
    });

    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
}

export const verifyOtp = verifyTelegramOtp;

/**
 * Exchanges a refresh token for a new access/refresh token pair.
 */
export async function refreshToken(req: Request, res: Response) {
  try {
    const { refreshToken: token } = req.body || {};
    if (!token) {
      return res.status(400).json({ error: 'refreshToken is required' });
    }

    const record = await sessionService.findByRefreshToken(String(token));
    if (!record || !record.user) {
      throw new AuthError(
        AuthErrors.INVALID_TOKEN.code,
        AuthErrors.INVALID_TOKEN.statusCode,
        AuthErrors.INVALID_TOKEN.message,
      );
    }

    const tokens = await sessionService.issueTokens(record.user, record.deviceId, {
      profileVerify: record.profileVerify,
    });

    return res.json(tokens);
  } catch (err) {
    return handleError(res, err);
  }
}

/**
 * Updates the authenticated user's profile (username, avatar, gender, dob).
 */
export async function updateProfile(req: Request, res: Response) {
  try {
    const auth = req.auth;
    if (!auth) {
      return res.status(401).json({ error: AuthErrors.INVALID_TOKEN.message });
    }

    const { username, profileImage, gender, dob } = req.body || {};
    const genderValue =
      typeof gender === 'string' && Object.values(UserGender).includes(gender as UserGender)
        ? (gender as UserGender)
        : undefined;

    const profile = await userService.updateProfile(auth.sub, {
      username: username ? String(username) : undefined,
      profileImage: profileImage ? String(profileImage) : undefined,
      gender: genderValue,
      dob: dob ? new Date(dob) : undefined,
    });

    await sessionService.setProfileVerified(auth.sessionId);
    await otpService.clearSetupToken(auth.sub);

    const user = await userService.findById(auth.sub);
    return res.json({
      user: {
        id: user?.id,
        phoneNumber: user?.phoneNumber,
        profile,
      },
    });
  } catch (err) {
    return handleError(res, err);
  }
}
