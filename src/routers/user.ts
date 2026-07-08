import express from 'express';
import { UserLoginController, UserProfileController, UserVehicleController, AuthController } from '../controller';
import { requireAuth } from '../middleware/userMiddleware';
import { profileImageUpload, handleUploadError } from '../utils/uploadMiddleware';

const router = express.Router();
const controller = new UserLoginController();
const profileController = new UserProfileController();
const vehicleController = new UserVehicleController();
const authController = new AuthController();

router.post('/otp/request', controller.requestTelegramOtp);
router.post('/otp/verify', controller.verifyTelegramOtp);
router.post('/otp/sms/request', controller.requestSmsOtp);
router.post('/otp/sms/verify', controller.verifySmsOtp);
router.post('/otp/resend/telegram', controller.resendTelegramOtp);
router.post('/otp/resend/sms', controller.resendSmsOtp);
router.post('/token/refresh', controller.refreshSession);
router.post('/logout', requireAuth, controller.logout);
router.post('/profile', requireAuth, profileImageUpload.single('image'), handleUploadError, profileController.updateProfile);

router.get('/auth/authorize', authController.authorize);
router.get('/auth/callback', authController.callback);
router.get('/auth/login-token/validate', authController.validateLoginToken);

router.get('/vehicles', requireAuth, vehicleController.listVehicles);
router.post('/vehicles', requireAuth, vehicleController.createVehicle);
router.get('/vehicles/:id', requireAuth, vehicleController.getVehicle);
router.put('/vehicles/:id', requireAuth, vehicleController.updateVehicle);
router.delete('/vehicles/:id', requireAuth, vehicleController.deleteVehicle);

export default router;
