import express from 'express';
import {
  confirmTelegramLink,
  requestOtp,
  requestTelegramLink,
  requestTelegramOtp,
  updateProfile,
  verifyOtp,
  verifyTelegramOtp,
} from '../controller';

const router = express.Router();

router.post('/telegram/otp/request', requestTelegramOtp);
router.post('/telegram/link/request', requestTelegramLink);
router.post('/telegram/link/confirm', confirmTelegramLink);
router.post('/telegram/otp/verify', verifyTelegramOtp);
router.post('/otp/request', requestOtp);
router.post('/otp/verify', verifyOtp);
router.post('/profile', updateProfile);

export default router;
