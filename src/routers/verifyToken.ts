import express from 'express';
import { VerifyTokenController } from '../controller/verifyTokenController';
import { requireAuthForVerifyToken } from '../middleware/userMiddleware';
import { serveCachedVerify } from '../middleware/verifyCacheMiddleware';

const router = express.Router();
const controller = new VerifyTokenController();

router.get(
  '/verify-token',
  serveCachedVerify('verify-token'),
  requireAuthForVerifyToken,
  controller.list,
);

export default router;
