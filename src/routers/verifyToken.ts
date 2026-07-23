import express from 'express';
import { VerifyTokenController } from '../controller/verifyTokenController';
import { requirePublishableApiKey } from '../middleware/requirePublishableApiKey';

const router = express.Router();
const controller = new VerifyTokenController();

router.get('/verify-token/:id', requirePublishableApiKey, controller.getById);
router.get('/verify-token', requirePublishableApiKey, controller.list);

export default router;
