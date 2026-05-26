import express from 'express';
import jwt from 'jsonwebtoken';
import { UserAuthService } from '../../services/userAuthService';
import { SessionService } from '../../services/sessionService';
import { UserService } from '../../services/userService';
import { AuthError } from '../../utils/errors';

const router = express.Router();
const authService = new UserAuthService();
const sessionService = new SessionService();
const userService = new UserService();
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret';

router.post('/telegram/login', async (req, res) => {
  try {
    const payload = req.body;
    const ip = req.ip || (req.headers['x-forwarded-for'] as string) || undefined;
    const userAgent = req.get('user-agent') || undefined;

    const result = await authService.loginWithTelegram(payload, ip, userAgent);

    return res.json({
      isNewUser: result.isNewUser,
      authentikSub: result.authentikSub,
      user: result.user,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      accessTokenExpiresAt: result.accessTokenExpiresAt,
      refreshTokenExpiresAt: result.refreshTokenExpiresAt,
      sessionId: result.sessionId,
    });
  } catch (err: any) {
    console.error('Telegram login error:', err);
    if (err instanceof AuthError) {
      return res.status(err.statusCode).json({ error: err.message, code: err.code });
    }
    return res.status(500).json({ error: err?.message || 'Internal server error' });
  }
});

router.post('/otp/request', async (req, res) => {
  try {
    const { phone, telegramChatId, delivery } = req.body || {};
    if (!phone) {
      return res.status(400).json({ error: 'phone is required' });
    }

    const ip = req.ip || (req.headers['x-forwarded-for'] as string) || undefined;
    const userAgent = req.get('user-agent') || undefined;

    const deliveryValue =
      delivery === 'sms' || delivery === 'telegram' || delivery === 'auto' ? delivery : 'auto';

    const result = await authService.requestOtp(
      String(phone),
      ip,
      userAgent,
      telegramChatId,
      deliveryValue,
    );

    if (!result.success) {
      const status = result.cooldownSeconds ? 429 : 400;
      return res.status(status).json({
        error: result.error || 'Unable to request OTP',
        cooldownSeconds: result.cooldownSeconds,
      });
    }

    return res.json({
      requestId: result.requestId,
      expiresAt: result.expiresAt,
      debugCode: result.debugCode,
    });
  } catch (err: any) {
    console.error('OTP request error:', err);
    return res.status(500).json({ error: err?.message || 'Internal server error' });
  }
});

router.post('/otp/verify', async (req, res) => {
  try {
    const { phone, code, requestId } = req.body || {};
    if (!phone || !code || !requestId) {
      return res.status(400).json({ error: 'phone, code, and requestId are required' });
    }

    const ip = req.ip || (req.headers['x-forwarded-for'] as string) || undefined;
    const userAgent = req.get('user-agent') || undefined;

    const result = await authService.verifyOtp(String(phone), String(code), String(requestId), ip, userAgent);

    if (!result.success) {
      return res.status(400).json({ error: result.error || 'Invalid OTP' });
    }

    return res.json({
      isNewUser: result.isNewUser,
      authentikSub: result.authentikSub,
      user: result.user,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      accessTokenExpiresAt: result.accessTokenExpiresAt,
      refreshTokenExpiresAt: result.refreshTokenExpiresAt,
      sessionId: result.sessionId,
    });
  } catch (err: any) {
    console.error('OTP verify error:', err);
    return res.status(500).json({ error: err?.message || 'Internal server error' });
  }
});

router.post('/profile', async (req, res) => {
  try {
    const authHeader = req.get('authorization') || '';
    const tokenMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!tokenMatch) {
      return res.status(401).json({ error: 'Missing bearer token' });
    }

    const accessToken = tokenMatch[1];
    try {
      jwt.verify(accessToken, JWT_SECRET as any);
    } catch (err: any) {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }

    const session = await sessionService.validateAccessToken(accessToken);
    if (!session) {
      return res.status(401).json({ error: 'Invalid session' });
    }

    const user = await userService.findById(session.userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    const { fullName, dateOfBirth, gender, avatarUrl } = req.body || {};
    if (!fullName && !dateOfBirth && !gender && !avatarUrl) {
      return res.status(400).json({ error: 'No profile fields provided' });
    }

    const nameParts = typeof fullName === 'string' ? fullName.trim().split(/\s+/) : [];
    const firstName = nameParts.length > 0 ? nameParts[0] : undefined;
    const lastName = nameParts.length > 1 ? nameParts.slice(1).join(' ') : undefined;

    const metadata = {
      ...(user.metadata || {}),
      ...(dateOfBirth ? { dateOfBirth } : {}),
      ...(gender ? { gender } : {}),
    };

    const updated = await userService.updateUserProfile(user.id, {
      firstName: firstName || user.firstName,
      lastName: lastName || user.lastName,
      avatar: avatarUrl || user.avatar,
      metadata,
    });

    return res.json({ user: updated });
  } catch (err: any) {
    console.error('Profile setup error:', err);
    return res.status(500).json({ error: err?.message || 'Internal server error' });
  }
});

export default router;
