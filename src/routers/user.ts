import express from 'express';
import {
  UserLoginController,
  UserProfileController,
  UserInfoController,
  UserVehicleController,
} from '../controller';
import { requireAuth } from '../middleware/userMiddleware';
import { profileImageUpload, handleUploadError } from '../utils/uploadMiddleware';

const router = express.Router();
const controller = new UserLoginController();
const profileController = new UserProfileController();
const infoController = new UserInfoController();
const vehicleController = new UserVehicleController();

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
// OIDC back-channel logout — called by Authentik itself (Logout URI on the
// provider). Authenticated by logout_token signature, NOT requireAuth.
router.post('/auth/logout', controller.backchannelLogout);
router.get('/profile', requireAuth, profileController.getProfile);
router.get('/info', requireAuth, infoController.info);
router.put(
  '/profile',
  requireAuth,
  profileImageUpload.single('image'),
  handleUploadError,
  profileController.updateProfile,
);
router.put(
  '/profile/image',
  requireAuth,
  profileImageUpload.single('image'),
  handleUploadError,
  profileController.updateProfileImage,
);

router.get('/vehicles', requireAuth, vehicleController.listVehicles);
router.post('/vehicles', requireAuth, vehicleController.createVehicle);
router.get('/vehicles/:id', requireAuth, vehicleController.getVehicle);
router.patch('/vehicles/:id', requireAuth, vehicleController.updateVehicle);
router.delete('/vehicles/:id', requireAuth, vehicleController.deleteVehicle);

export default router;
