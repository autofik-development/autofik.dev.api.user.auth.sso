import express, { NextFunction, Request, Response } from 'express';
import { PlasgateSmsClient } from '../config';

const router = express.Router();

function requireWebhookToken(req: Request, res: Response, next: NextFunction) {
  const expected = process.env.AUTHENTIK_SMS_WEBHOOK_TOKEN;
  if (!expected) {
    return res.status(500).json({ error: 'Webhook token not configured' });
  }
  const auth = req.headers.authorization;
  const match = auth?.match(/^Bearer (.+)$/i);
  if (!match || match[1] !== expected) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  return next();
}

// Adapter: Authentik Generic SMS → PlasGate
// Authentik POSTs { From, To, Body }; we reshape and forward with X-Secret + private_key
router.post('/authentik/sms', requireWebhookToken, async (req: Request, res: Response) => {
  const { To, Body } = req.body as { From?: string; To?: string; Body?: string };

  if (!To || !Body) {
    return res.status(400).json({ error: 'Missing To or Body' });
  }

  const privateKey = process.env.PLASGATE_PRIVATE_KEY;
  const secretKey = process.env.PLASGATE_SECRET_KEY;
  if (!privateKey || !secretKey) {
    return res.status(500).json({ error: 'SMS gateway credentials not configured' });
  }

  const client = new PlasgateSmsClient({
    privateKey,
    secretKey,
    sender: process.env.PLASGATE_SENDER,
    baseUrl: process.env.PLASGATE_BASE_URL,
  });

  const result = await client.send(To, Body);

  if (!result.success) {
    console.error('[AuthentikSmsWebhook] PlasGate error:', result.error);
    return res.status(502).json({ error: result.error });
  }

  return res.status(200).json({ success: true });
});

export default router;
