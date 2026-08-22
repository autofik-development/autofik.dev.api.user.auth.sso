import express from 'express';
import { MechanicVerifyTokenController } from '../controller/mechanicVerifyTokenController';
import { requirePublishableApiKey } from '../middleware/requirePublishableApiKey';

const router = express.Router();
const controller = new MechanicVerifyTokenController();

router.get('/verify-token/:id', requirePublishableApiKey, controller.getById);
router.get('/verify-token', requirePublishableApiKey, controller.list);

export default router;
