import express from 'express';
import { UserLoginController} from '../controller';
import { requireAuth } from '../middleware/userMiddleware';

const router = express.Router();
const controller = new UserLoginController();

router.post('/telegram/otp/request', controller.requestTelegramOtp);
router.post('/telegram/otp/verify', controller.verifyTelegramOtp);
router.post('/sms/otp/request', controller.requestSmsOtp);
router.post('/sms/otp/verify', controller.verifySmsOtp);
router.post('/token/refresh', controller.refreshToken);
router.post('/profile', requireAuth, controller.updateProfile);

export default router;
