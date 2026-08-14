import axios, { AxiosInstance } from 'axios';

export interface PlasgateSmsConfig {
  privateKey: string;
  secretKey: string;
  sender?: string;
  baseUrl?: string;
  // 11-character Android SMS Retriever API hash, appended to OTP messages so the
  // app can auto-read the code. See https://developers.google.com/identity/sms-retriever/verify
  appHash?: string;
}

const SMS_RETRIEVER_MAX_BYTES = 140;

export type SmsGatewayResult<T> = { success: true; result: T } | { success: false; error: string };

export interface SmsRequestStatus {
  to: string;
  messageId?: string;
}

const DEFAULT_BASE_URL = 'https://cloudapi.plasgate.com';
const DEFAULT_SENDER = 'SMS OTP';

// Plasgate returns field errors as an object, e.g. { message: { to: 'Invalid phone number' } }.
// Flatten those to "to: Invalid phone number" so the detail survives into logs and API responses.
function formatGatewayError(raw: unknown): string {
  if (typeof raw === 'string') {
    return raw;
  }
  if (raw && typeof raw === 'object') {
    const parts = Object.entries(raw as Record<string, unknown>).map(
      ([field, detail]) =>
        `${field}: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`,
    );
    if (parts.length) {
      return parts.join('; ');
    }
  }
  return 'Unknown SMS Gateway error';
}

export class PlasgateSmsClient {
  private client: AxiosInstance;
  private privateKey: string;
  private sender: string;
  private appHash?: string;

  constructor(config: PlasgateSmsConfig) {
    this.privateKey = config.privateKey;
    this.sender = config.sender || DEFAULT_SENDER;
    this.appHash = config.appHash;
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
    const content = this.buildOtpContent(code);
    return this.call<SmsRequestStatus>('/rest/send', { sender: this.sender, to, content });
  }

  // Android SMS Retriever API requires: starts with "<#>", contains the OTP, ends
  // with the 11-char app hash on its own line with nothing after it, <=140 bytes total.
  private buildOtpContent(code: string): string {
    const body = `<#> Your verification code is ${code}. Valid for 5 minutes.`;
    const content = this.appHash ? `${body}\n${this.appHash}` : body;
    const byteLength = Buffer.byteLength(content, 'utf8');
    if (byteLength > SMS_RETRIEVER_MAX_BYTES) {
      console.warn(
        `[Plasgate] OTP message is ${byteLength} bytes, exceeds the ${SMS_RETRIEVER_MAX_BYTES}-byte SMS Retriever limit — Android auto-fill may not trigger`,
      );
    }
    return content;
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
      // Plasgate answers 203 when X-Secret is rejected. It is a 2xx, so axios resolves it —
      // without this guard a bad secret would be reported as a successful send.
      if (res.status === 203) {
        console.error('[Plasgate] 203 — credentials rejected, message NOT sent');
        return { success: false, error: 'Plasgate rejected the credentials (203)' };
      }
      return { success: true, result: res.data };
    } catch (error: any) {
      console.error('[Plasgate]', error?.response?.status, JSON.stringify(error?.response?.data));
      const raw =
        error?.response?.data?.message ??
        error?.response?.data?.error ??
        error?.message ??
        'Unknown SMS Gateway error';
      return { success: false, error: formatGatewayError(raw) };
    }
  }
}
