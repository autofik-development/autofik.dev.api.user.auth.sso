export class SmsService {
  async sendOtp(phone: string, code: string): Promise<{ provider: string }> {
    const provider = process.env.SMS_PROVIDER || 'mock';

    if (provider === 'mock') {
      console.log(`[SMS:mock] OTP for ${phone}: ${code}`);
      return { provider };
    }

    // TODO: integrate real SMS provider based on SMS_PROVIDER.
    console.log(`[SMS:${provider}] OTP for ${phone}: ${code}`);
    return { provider };
  }
}
