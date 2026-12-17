import axios from 'axios';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { AppDataSource, getRedisClient } from '../../src/config';
import { Channel } from '../../src/enum';
import { UserOtpService } from '../../src/services/userOtpService';
import { req } from './helpers/request';

// Replace the shared SMS stub with the real client in this file only.
vi.unmock('../../src/config');

const telegram = vi.fn();
const sms = vi.fn();
const originalAdapter = axios.defaults.adapter;
const phone = '+85512345678';
const telegramSuccess = { ok: true, result: { request_id: 'telegram-request' } };

describe('OTP circuit breakers (integration)', () => {
  beforeAll(async () => {
    // Exercise both real clients. Intercept HTTP below the breakers so no OTP leaves the test.
    vi.stubEnv('TELEGRAM_GATEWAY_TEST', 'false');
    axios.defaults.adapter = async (config) => {
      let data;
      if (config.url === '/sendVerificationMessage') {
        data = await telegram(JSON.parse(config.data), config.signal);
      } else if (config.url === '/rest/send') {
        data = await sms(JSON.parse(config.data), config.signal);
      } else {
        throw new Error(`Unexpected external request ${config.url}`);
      }
      return { data, status: 200, statusText: 'OK', headers: {}, config };
    };
    await AppDataSource.initialize();
    await getRedisClient().ping();
  });

  beforeEach(() => {
    vi.stubEnv('OTP_REQUEST_TIMEOUT_MS', '6000');
    telegram.mockReset().mockResolvedValue(telegramSuccess);
    sms.mockReset().mockResolvedValue({ messageId: 'sms-request' });
  });

  afterEach(async () => {
    vi.useRealTimers();
    await getRedisClient().flushdb();
  });

  afterAll(async () => {
    axios.defaults.adapter = originalAdapter;
    vi.unstubAllEnvs();
    await AppDataSource.destroy();
  });

  it('keeps only the SMS login active when Telegram replies after the timeout', async () => {
    vi.stubEnv('OTP_REQUEST_TIMEOUT_MS', '50');
    let replyLate!: (data: typeof telegramSuccess) => void;
    telegram.mockReturnValueOnce(
      new Promise((resolve) => {
        replyLate = resolve;
      }),
    );
    const app = createApp();
    const response = await req(app).post('/api/user/otp/request').send({ phone });

    expect(response.status).toBe(200);
    expect(response.body.data.channel).toBe('sms');
    expect(telegram).toHaveBeenCalledTimes(1);
    expect(telegram.mock.calls[0][1].aborted).toBe(true);
    expect(sms).toHaveBeenCalledTimes(1);
    const { to, content } = sms.mock.calls[0][0];
    expect(to).toBe(phone.slice(1));
    const code = content.match(/\d{6}/)?.[0];
    expect(code).toBeDefined();

    replyLate(telegramSuccess);
    await new Promise<void>((resolve) => setImmediate(resolve));
    const { requestId } = response.body.data;
    const redis = getRedisClient();
    expect(await redis.get('otp:telegram-request')).toBeNull();
    expect(await redis.get(`otp_active:${phone}`)).toBe(requestId);
    expect(JSON.parse((await redis.get(`otp:${requestId}`))!)).toMatchObject({
      phone,
      channel: Channel.OTP_SMS,
      smsCode: code,
    });

    const verified = await req(app)
      .post('/api/user/otp/sms/verify')
      .send({ requestId, code, deviceId: 'otp-fallback-device' });
    expect(verified.status).toBe(200);
    expect(await redis.get(`otp:${requestId}`)).toBeNull();
  });

  it('returns 502 and stores no active OTP when both sends time out', async () => {
    vi.stubEnv('OTP_REQUEST_TIMEOUT_MS', '50');
    const stalled = () => new Promise(() => {});
    telegram.mockImplementationOnce(stalled);
    sms.mockImplementationOnce(stalled);

    const response = await req(createApp()).post('/api/user/otp/request').send({ phone });

    expect(response.status).toBe(502);
    expect(response.body.code).toBe('SMS_GATEWAY_ERROR');
    for (const gateway of [telegram, sms]) {
      expect(gateway).toHaveBeenCalledTimes(1);
      expect(gateway.mock.calls[0][1].aborted).toBe(true);
    }
    expect(await getRedisClient().get(`otp_active:${phone}`)).toBeNull();
  });

  it('accepts a Telegram response at 5999 ms without sending SMS', async () => {
    vi.useFakeTimers();
    telegram.mockImplementationOnce(async () => {
      await vi.advanceTimersByTimeAsync(5999);
      return telegramSuccess;
    });
    const result = await new UserOtpService().requestOtp(phone);
    expect(result).toMatchObject({ channel: 'telegram', requestId: 'telegram-request' });
    expect(sms).not.toHaveBeenCalled();
    expect(await getRedisClient().get(`otp_active:${phone}`)).toBe('telegram-request');
  });

  it('shares Telegram failures across phones, skips the next send and recovers after 30s', async () => {
    vi.useFakeTimers();
    const service = new UserOtpService();
    telegram.mockRejectedValue(new Error('Telegram unavailable'));
    for (const number of ['+85512345671', '+85512345672', '+85512345673']) {
      expect((await service.requestOtp(number)).channel).toBe('sms');
    }

    telegram.mockResolvedValue(telegramSuccess);
    await vi.advanceTimersByTimeAsync(29999);
    expect((await service.resendOtp(phone)).channel).toBe('sms');
    expect(telegram).toHaveBeenCalledTimes(3);
    expect(sms).toHaveBeenCalledTimes(4);

    await vi.advanceTimersByTimeAsync(1);
    expect((await service.requestOtp(phone)).channel).toBe('telegram');
    expect(telegram).toHaveBeenCalledTimes(4);
    expect(sms).toHaveBeenCalledTimes(4);
  });

  it('shares the SMS breaker across direct and fallback sends without disabling Telegram', async () => {
    const service = new UserOtpService();
    sms.mockRejectedValue(new Error('SMS unavailable'));
    for (const number of ['+85512345671', '+85512345672', '+85512345673']) {
      await expect(service.sendSmsOtp(number)).rejects.toMatchObject({
        code: 'SMS_GATEWAY_ERROR',
        statusCode: 502,
        message: 'SMS unavailable',
      });
    }

    telegram.mockRejectedValueOnce(new Error('Telegram unavailable'));
    await expect(service.requestOtp(phone)).rejects.toMatchObject({
      code: 'SMS_GATEWAY_ERROR',
      statusCode: 502,
      message: 'SMS OTP gateway temporarily unavailable',
    });
    expect(sms).toHaveBeenCalledTimes(3);
    expect(await getRedisClient().get(`otp_active:${phone}`)).toBeNull();
    expect((await service.requestOtp(phone)).channel).toBe('telegram');
  });
});
