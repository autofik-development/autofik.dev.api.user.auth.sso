import express from 'express';
import { MechanicLoginController } from '../controller';
import { requireAuth } from '../middleware/mechanicMiddleware';

const router = express.Router();
const controller = new MechanicLoginController();

router.post('/garage/code/verify', controller.verifyGarageCode);
router.get('/auth/start', controller.authStart);
router.get('/auth/callback', controller.authCallback);
router.post('/otp/request', controller.requestTelegramOtp);
router.post('/otp/verify', controller.verifyTelegramOtp);
router.post('/otp/sms/request', controller.requestSmsOtp);
router.post('/otp/sms/verify', controller.verifySmsOtp);
router.post('/otp/resend/telegram', controller.resendTelegramOtp);
router.post('/otp/resend/sms', controller.resendSmsOtp);
router.post('/token/refresh', requireAuth, controller.refreshSession);
router.post('/logout', requireAuth, controller.logout);
router.post('/logout/all', requireAuth, controller.logoutAll);
router.post('/auth/logout', controller.backchannelLogout);

export default router;
