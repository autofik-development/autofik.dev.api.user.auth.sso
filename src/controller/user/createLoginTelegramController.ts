import express from 'express';
import { UserAuthService } from '../../services/userAuthService';

const router = express.Router();
const authService = new UserAuthService();

router.post('/telegram/login', async (req, res) => {
  try {
    const payload = req.body;
    const ip = req.ip || (req.headers['x-forwarded-for'] as string) || undefined;
    const userAgent = req.get('user-agent') || undefined;

    const result = await authService.loginWithTelegram(payload, ip, userAgent);

    res.json({
      user: result.user,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      accessTokenExpiresAt: result.accessTokenExpiresAt,
      refreshTokenExpiresAt: result.refreshTokenExpiresAt,
      sessionId: result.sessionId,
    });
  } catch (err: any) {
    console.error('Telegram login error:', err);
    res.status(500).json({ error: err?.message || 'Internal server error' });
  }
});

export default router;
