import axios, { AxiosInstance } from 'axios';

export interface PlasgateSmsConfig {
  privateKey: string;
  secretKey: string;
  sender?: string;
  baseUrl?: string;
}

export type SmsGatewayResult<T> =
  | { success: true; result: T }
  | { success: false; error: string };

export interface SmsRequestStatus {
  to: string;
  messageId?: string;
}

const DEFAULT_BASE_URL = 'https://cloudapi.plasgate.com';
const DEFAULT_SENDER = 'SMS OTP';

export class PlasgateSmsClient {
  private client: AxiosInstance;
  private privateKey: string;
  private sender: string;

  constructor(config: PlasgateSmsConfig) {
    this.privateKey = config.privateKey;
    this.sender = config.sender || DEFAULT_SENDER;
    this.client = axios.create({
      baseURL: config.baseUrl || DEFAULT_BASE_URL,
      headers: {
        'X-Secret': config.secretKey,
        'Content-Type': 'application/json',
      },
    });
  }

  async sendOtp(phone: string, code: string): Promise<SmsGatewayResult<SmsRequestStatus>> {
    // Plasgate expects phone without leading +
    const to = phone.startsWith('+') ? phone.slice(1) : phone;
    const content = `Your verification code is ${code}. Valid for 5 minutes.`;
    return this.call<SmsRequestStatus>('/rest/send', { sender: this.sender, to, content });
  }

  async send(phone: string, content: string): Promise<SmsGatewayResult<SmsRequestStatus>> {
    const to = phone.startsWith('+') ? phone.slice(1) : phone;
    return this.call<SmsRequestStatus>('/rest/send', { sender: this.sender, to, content });
  }

  private async call<T>(
    endpoint: string,
    body: Record<string, unknown>,
  ): Promise<SmsGatewayResult<T>> {
    try {
      const res = await this.client.post<T>(endpoint, body, {
        params: { private_key: this.privateKey },
      });
      return { success: true, result: res.data };
    } catch (error: any) {
      console.error('[Plasgate]', error?.response?.status, JSON.stringify(error?.response?.data));
      const message =
        error?.response?.data?.message ||
        error?.response?.data?.error ||
        error?.message ||
        'Unknown SMS Gateway error';
      return { success: false, error: message };
    }
  }
}
