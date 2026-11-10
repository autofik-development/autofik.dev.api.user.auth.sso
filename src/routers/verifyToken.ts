import express from 'express';
import { VerifyTokenController } from '../controller/verifyTokenController';
import { requireAuthForVerifyToken } from '../middleware/userMiddleware';

const router = express.Router();
const controller = new VerifyTokenController();

router.get('/verify-token', requireAuthForVerifyToken, controller.list);
router.get('/billing/verify-token', requireAuthForVerifyToken, controller.billingVerifyToken);

export default router;
