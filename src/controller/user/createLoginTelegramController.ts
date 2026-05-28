import express from 'express';
import jwt from 'jsonwebtoken';
import { UserAuthService } from '../../services/userAuthService';
import { SessionService } from '../../services/sessionService';
import { UserService } from '../../services/userService';
import { AuthError } from '../../utils/errors';
import { UserGender } from '../../entities/userProfile';
import { TelegramLinkService } from '../../services/telegramLinkService';

const router = express.Router();
const authService = new UserAuthService();
const sessionService = new SessionService();
const userService = new UserService();
const telegramLinkService = new TelegramLinkService();
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret';

// router.post('/telegram/login', async (req, res) => {
//   try {
//     const payload = req.body;
//     const ip = req.ip || (req.headers['x-forwarded-for'] as string) || undefined;
//     const userAgent = req.get('user-agent') || undefined;

//     const result = await authService.loginWithTelegram(payload, ip, userAgent);

//     return res.json({
//       isNewUser: result.isNewUser,
//       authentikSub: result.authentikSub,
//       user: result.user,
//       accessToken: result.accessToken,
//       refreshToken: result.refreshToken,
//       accessTokenExpiresAt: result.accessTokenExpiresAt,
//       refreshTokenExpiresAt: result.refreshTokenExpiresAt,
//       sessionId: result.sessionId,
//     });
//   } catch (err: any) {
//     console.error('Telegram login error:', err);
//     if (err instanceof AuthError) {
//       return res.status(err.statusCode).json({ error: err.message, code: err.code });
//     }
//     return res.status(500).json({ error: err?.message || 'Internal server error' });
//   }
// });

router.post('/telegram/otp/request', async (req, res) => {
  try {
    const { phone, telegramChatId } = req.body || {};
    if (!phone) {
      return res.status(400).json({ error: 'phone is required' });
    }

    const ip = req.ip || (req.headers['x-forwarded-for'] as string) || undefined;
    const userAgent = req.get('user-agent') || undefined;

    let resolvedChatId = telegramChatId;
    if (!resolvedChatId) {
      const link = await telegramLinkService.getVerifiedLinkByPhone(String(phone));
      resolvedChatId = link?.telegramChatId;
    }

    if (!resolvedChatId) {
      return res.status(400).json({
        error: 'Telegram chat is not linked. Open the bot to link your phone first.',
      });
    }

    const result = await authService.requestOtp(
      String(phone),
      ip,
      userAgent,
      resolvedChatId,
      'telegram',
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
    console.error('Telegram OTP request error:', err);
    return res.status(500).json({ error: err?.message || 'Internal server error' });
  }
});

router.post('/telegram/link/request', async (req, res) => {
  try {
    const { phone } = req.body || {};
    if (!phone) {
      return res.status(400).json({ error: 'phone is required' });
    }

    const link = await telegramLinkService.createLinkToken(String(phone));
    const botUsername = process.env.TELEGRAM_BOT_USERNAME;
    const deepLink = botUsername
      ? `https://t.me/${botUsername}?start=link_${link.linkToken}`
      : undefined;

    return res.json({
      linkToken: link.linkToken,
      expiresAt: link.expiresAt,
      botLink: deepLink,
    });
  } catch (err: any) {
    console.error('Telegram link request error:', err);
    return res.status(500).json({ error: err?.message || 'Internal server error' });
  }
});

router.post('/telegram/link/confirm', async (req, res) => {
  try {
    const { token, telegramUserId, telegramChatId, telegramUsername } = req.body || {};
    if (!token || !telegramUserId || !telegramChatId) {
      return res.status(400).json({
        error: 'token, telegramUserId, and telegramChatId are required',
      });
    }

    const linked = await telegramLinkService.confirmLinkToken({
      token: String(token),
      telegramUserId: String(telegramUserId),
      telegramChatId: String(telegramChatId),
      telegramUsername: telegramUsername ? String(telegramUsername) : undefined,
    });

    if (!linked) {
      return res.status(400).json({ error: 'Invalid or expired link token' });
    }

    return res.json({ success: true });
  } catch (err: any) {
    console.error('Telegram link confirm error:', err);
    return res.status(500).json({ error: err?.message || 'Internal server error' });
  }
});

router.post('/telegram/otp/verify', async (req, res) => {
  try {
    const { phone, code, requestId } = req.body || {};
    if (!phone || !code || !requestId) {
      return res.status(400).json({ error: 'phone, code, and requestId are required' });
    }

    const ip = req.ip || (req.headers['x-forwarded-for'] as string) || undefined;
    const userAgent = req.get('user-agent') || undefined;

    const result = await authService.verifyOtp(
      String(phone),
      String(code),
      String(requestId),
      ip,
      userAgent,
    );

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
    console.error('Telegram OTP verify error:', err);
    return res.status(500).json({ error: err?.message || 'Internal server error' });
  }
});

router.post('/otp/request', async (req, res) => {
  try {
    const { phone } = req.body || {};
    if (!phone) {
      return res.status(400).json({ error: 'phone is required' });
    }

    const ip = req.ip || (req.headers['x-forwarded-for'] as string) || undefined;
    const userAgent = req.get('user-agent') || undefined;

    const result = await authService.requestOtp(
      String(phone),
      ip,
      userAgent,
      undefined,
      'auto',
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

    if (dateOfBirth) {
      // Date of birth is not part of the current profile schema.
      console.warn('dateOfBirth provided but not stored in profile schema');
    }

    const genderValue =
      typeof gender === 'string' && Object.values(UserGender).includes(gender as UserGender)
        ? (gender as UserGender)
        : undefined;

    await userService.updateUserProfile(user.id, {
      firstName: firstName || user.profile?.firstName,
      lastName: lastName || user.profile?.lastName,
      profileImage: avatarUrl || user.profile?.profileImage,
      gender: genderValue || user.profile?.gender,
    });

    const refreshed = await userService.findById(user.id);
    return res.json({ user: refreshed });
  } catch (err: any) {
    console.error('Profile setup error:', err);
    return res.status(500).json({ error: err?.message || 'Internal server error' });
  }
});

export default router;
