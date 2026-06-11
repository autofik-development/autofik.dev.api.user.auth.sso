import express from 'express';
import {
  refreshToken,
  requestOtp,
  requestTelegramOtp,
  updateProfile,
  verifyOtp,
  verifyTelegramOtp,
} from '../controller';
import { requireAuth } from '../middleware/userMiddleware';

const router = express.Router();

router.post('/telegram/otp/request', requestTelegramOtp);
router.post('/telegram/otp/verify', verifyTelegramOtp);
router.post('/otp/request', requestOtp);
router.post('/otp/verify', verifyOtp);
router.post('/token/refresh', refreshToken);
router.post('/profile', requireAuth, updateProfile);

export default router;
