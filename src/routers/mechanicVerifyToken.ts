import express from 'express';
import { MechanicVerifyTokenController } from '../controller/mechanicVerifyTokenController';
import { MechanicVerifyBillingController } from '../controller/mechanicVerifyBillingController';
import { requireAuthForVerifyToken } from '../middleware/mechanicMiddleware';

const router = express.Router();
const controller = new MechanicVerifyTokenController();
const billingController = new MechanicVerifyBillingController();

router.get('/verify-token', requireAuthForVerifyToken, controller.list);
router.get('/verify-billing/token', requireAuthForVerifyToken, billingController.verifyToken);
router.get('/verify-billing/profile', requireAuthForVerifyToken, billingController.verifyProfile);

export default router;
