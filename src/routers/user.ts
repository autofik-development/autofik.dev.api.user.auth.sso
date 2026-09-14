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
// Adopts a login the app completed against Authentik itself. No requireAuth:
// this is what creates the session requireAuth resolves against, so the handler
// verifies the bearer token via JWKS on its own.
router.post('/auth/session', controller.bootstrapSession);
// requireAuthForSetup rather than requireAuth: both must work for a customer
// still in onboarding, whose session is `unauth` until a profile and a vehicle
// exist. Without that they cannot renew an expiring token or abandon a signup.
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
