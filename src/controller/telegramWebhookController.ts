import express from 'express';
import { TelegramLinkService } from '../services/telegramLinkService';

const router = express.Router();
const telegramLinkService = new TelegramLinkService();

router.post('/telegram/webhook', async (req, res) => {
  try {
    const secretToken = process.env.TELEGRAM_WEBHOOK_SECRET;
    if (secretToken) {
      const header = req.get('x-telegram-bot-api-secret-token');
      if (!header || header !== secretToken) {
        return res.status(401).json({ error: 'Invalid Telegram secret token' });
      }
    }

    const update = req.body || {};
    const message = update.message;
    if (!message || typeof message.text !== 'string') {
      return res.status(200).json({ ok: true });
    }

    const text = message.text.trim();
    const match = text.match(/^\/start\s+link_(\w+)$/i);
    if (!match) {
      return res.status(200).json({ ok: true });
    }

    const token = match[1];
    const telegramUserId = message.from?.id ? String(message.from.id) : undefined;
    const telegramChatId = message.chat?.id ? String(message.chat.id) : undefined;
    const telegramUsername = message.from?.username ? String(message.from.username) : undefined;

    if (!telegramUserId || !telegramChatId) {
      return res.status(200).json({ ok: true });
    }

    await telegramLinkService.confirmLinkToken({
      token,
      telegramUserId,
      telegramChatId,
      telegramUsername,
    });

    return res.status(200).json({ ok: true });
  } catch (err: any) {
    console.error('Telegram webhook error:', err);
    return res.status(200).json({ ok: true });
  }
});

export default router;
