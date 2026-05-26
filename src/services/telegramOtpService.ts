import axios from 'axios';

export class TelegramOtpService {
  async sendOtp(params: { botToken: string; chatId: string | number; code: string; phone: string; purpose: string }) {
    const { botToken, chatId, code, phone, purpose } = params;
    const text = `Your ${purpose === 'login' ? 'login' : purpose} code is: ${code}\nPhone: ${phone}`;

    const url = `https://api.telegram.org/bot${botToken}/sendMessage`;
    await axios.post(url, {
      chat_id: chatId,
      text,
    });
  }
}

