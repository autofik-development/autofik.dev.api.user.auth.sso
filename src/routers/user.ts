import express from 'express';
import {
  UserLoginController,
  UserProfileController,
  UserInfoController,
  UserVehicleController,
} from '../controller';
import { requireAuth, requireAuthForSetup } from '../middleware/userMiddleware';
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
router.post('/otp/resend', controller.resendOtp);
// Where onboarding stands for the holder of the bearer access token. This is
// what a client calls once Authentik has handed it tokens: nothing is issued
// and nothing is handed over, it only reports the screen the customer belongs
// on. requireAuthForSetup provisions the local user as a side effect.
router.get('/auth/state', requireAuthForSetup, controller.authState);
// DEPRECATED — adopting a login is no longer necessary. Protected routes
// resolve an Authentik access token on their own, so a client goes straight
// from the token endpoint to /profile or /vehicles. No middleware because the
// handler verifies the bearer itself. Kept only so already-installed builds
// that still call it keep working; remove once those are out of circulation.
router.post('/auth/session', controller.bootstrapSession);
// requireAuthForSetup rather than requireAuth: both must work for a customer
// still in onboarding, who is not yet past the profile-and-vehicle bar.
// Without that they cannot renew an expiring token or abandon a signup.
router.post('/token/refresh', requireAuthForSetup, controller.refreshSession);
router.post('/logout', requireAuthForSetup, controller.logout);
router.post('/logout/all', requireAuth, controller.logoutAll);
// OIDC back-channel logout — called by Authentik itself (Logout URI on the
// provider). Authenticated by logout_token signature, NOT requireAuth.
router.post('/auth/logout', controller.backchannelLogout);
router.get('/profile', requireAuthForSetup, profileController.getProfile);
router.get('/info', requireAuthForSetup, infoController.info);
router.put(
  '/profile',
  requireAuthForSetup,
  profileImageUpload.single('image'),
  handleUploadError,
  profileController.updateProfile,
);
router.put(
  '/profile/image',
  requireAuthForSetup,
  profileImageUpload.single('image'),
  handleUploadError,
  profileController.updateProfileImage,
);

router.get('/vehicles', requireAuthForSetup, vehicleController.listVehicles);
router.post(
  '/vehicles',
  requireAuthForSetup,
  profileImageUpload.single('image'),
  handleUploadError,
  vehicleController.createVehicle,
);
router.get('/vehicles/:id', requireAuthForSetup, vehicleController.getVehicle);
router.patch(
  '/vehicles/:id',
  requireAuthForSetup,
  profileImageUpload.single('image'),
  handleUploadError,
  vehicleController.updateVehicle,
);
router.delete('/vehicles/:id', requireAuthForSetup, vehicleController.deleteVehicle);

export default router;
