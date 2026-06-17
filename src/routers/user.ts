import express from 'express';
import {
  createVehicle,
  deleteVehicle,
  getVehicle,
  listVehicles,
  refreshToken,
  requestOtp,
  requestSmsOtp,
  requestTelegramOtp,
  updateProfile,
  updateVehicle,
  verifyOtp,
  verifySmsOtp,
  verifyTelegramOtp,
} from '../controller';
import { requireAuth } from '../middleware/userMiddleware';

const router = express.Router();

router.post('/telegram/otp/request', requestTelegramOtp);
router.post('/telegram/otp/verify', verifyTelegramOtp);
router.post('/sms/otp/request', requestSmsOtp);
router.post('/sms/otp/verify', verifySmsOtp);
router.post('/otp/request', requestOtp);
router.post('/otp/verify', verifyOtp);
router.post('/token/refresh', refreshToken);
router.post('/profile', requireAuth, updateProfile);

router.post('/vehicle', requireAuth, createVehicle);
router.get('/vehicle', requireAuth, listVehicles);
router.get('/vehicle/:id', requireAuth, getVehicle);
router.patch('/vehicle/:id', requireAuth, updateVehicle);
router.delete('/vehicle/:id', requireAuth, deleteVehicle);

export default router;
