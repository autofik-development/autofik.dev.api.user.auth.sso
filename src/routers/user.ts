import express from 'express';
import { UserLoginController } from '../controller';
import { requireAuth } from '../middleware/userMiddleware';

const router = express.Router();
const controller = new UserLoginController();

router.post('/otp/request', controller.requestTelegramOtp);
router.post('/otp/verify', controller.verifyTelegramOtp);
router.post('/otp/sms/request', controller.requestSmsOtp);
router.post('/otp/sms/verify', controller.verifySmsOtp);
router.post('/otp/resend/telegram', controller.resendTelegramOtp);
router.post('/otp/resend/sms', controller.resendSmsOtp);
router.post('/token/refresh', controller.refreshSession);
router.post('/logout', requireAuth, controller.logout);
router.post('/profile', requireAuth, controller.updateProfile);

export default router;
