import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => {
  const mockPost = vi.fn();
  const mockCreate = vi.fn(() => ({ post: mockPost }));
  return { mockPost, mockCreate };
});

vi.mock('axios', () => ({
  default: { create: hoisted.mockCreate },
}));

import { TelegramGatewayClient } from '../../src/config/telegramGatewayConfig';

describe('TelegramGatewayClient', () => {
  beforeEach(() => {
    hoisted.mockPost.mockReset();
    hoisted.mockCreate.mockClear();
  });

  it('configures axios with a Bearer authorization header', () => {
    new TelegramGatewayClient({ apiToken: 'my-token' });

    expect(hoisted.mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        baseURL: 'https://gatewayapi.telegram.org',
        headers: expect.objectContaining({ Authorization: 'Bearer my-token' }),
      }),
    );
  });

  it('returns the result payload when the gateway responds with ok=true', async () => {
    hoisted.mockPost.mockResolvedValue({
      data: { ok: true, result: { request_id: 'req_1', phone_number: '+15551234567' } },
    });

    const client = new TelegramGatewayClient({ apiToken: 'token' });
    const result = await client.sendVerificationMessage({
      phone_number: '+15551234567',
      code_length: 6,
    });

    expect(result).toEqual({
      success: true,
      result: { request_id: 'req_1', phone_number: '+15551234567' },
    });
    expect(hoisted.mockPost).toHaveBeenCalledWith(
      '/sendVerificationMessage',
      expect.objectContaining({ phone_number: '+15551234567', code_length: 6 }),
    );
  });

  it('returns a failure result when the gateway responds with ok=false', async () => {
    hoisted.mockPost.mockResolvedValue({ data: { ok: false, error: 'PHONE_NUMBER_INVALID' } });

    const client = new TelegramGatewayClient({ apiToken: 'token' });
    const result = await client.checkSendAbility('+15551234567');

    expect(result).toEqual({ success: false, error: 'PHONE_NUMBER_INVALID' });
  });

  it('returns a failure result when the request throws', async () => {
    hoisted.mockPost.mockRejectedValue({ response: { data: { error: 'UNAUTHORIZED' } } });

    const client = new TelegramGatewayClient({ apiToken: 'token' });
    const result = await client.checkVerificationStatus('req_1', '123456');

    expect(result).toEqual({ success: false, error: 'UNAUTHORIZED' });
  });

  it('falls back to a generic error message when none is provided', async () => {
    hoisted.mockPost.mockRejectedValue(new Error('network down'));

    const client = new TelegramGatewayClient({ apiToken: 'token' });
    const result = await client.revokeVerificationMessage('req_1');

    expect(result).toEqual({ success: false, error: 'network down' });
  });
});
