import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const hoisted = vi.hoisted(() => ({
  mockValidate: vi.fn((): boolean => false),
}));

vi.mock('../../src/services/publishableApiKeyService', () => ({
  PublishableApiKeyService: { validate: hoisted.mockValidate },
}));

import { requirePublishableApiKey } from '../../src/middleware/requirePublishableApiKey';

function makeReqRes(apiKey?: string) {
  const header = vi.fn((name: string) =>
    name === 'x-publishable-api-key' ? apiKey : undefined,
  );
  const req = { header } as unknown as Request;

  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const res = { status } as unknown as Response;
  const next = vi.fn();

  return { req, res, json, status, next };
}

describe('requirePublishableApiKey', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 401 when the header is missing', async () => {
    const { req, res, next, status, json } = makeReqRes(undefined);

    await requirePublishableApiKey(req, res, next);

    expect(status).toHaveBeenCalledWith(401);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'INVALID_X_PUBLISHABLE_API_KEY' }),
    );
    expect(next).not.toHaveBeenCalled();
    expect(hoisted.mockValidate).not.toHaveBeenCalled();
  });

  it('returns 401 when the header is an empty/whitespace string', async () => {
    const { req, res, next, status } = makeReqRes('   ');

    await requirePublishableApiKey(req, res, next);

    expect(status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
    expect(hoisted.mockValidate).not.toHaveBeenCalled();
  });

  it('returns 401 when the key fails validation', async () => {
    hoisted.mockValidate.mockReturnValue(false);
    const { req, res, next, status, json } = makeReqRes('bad-key');

    await requirePublishableApiKey(req, res, next);

    expect(hoisted.mockValidate).toHaveBeenCalledWith('bad-key');
    expect(status).toHaveBeenCalledWith(401);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'INVALID_X_PUBLISHABLE_API_KEY', message: 'Invalid publishable API key' }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it('calls next() when the key passes validation', async () => {
    hoisted.mockValidate.mockReturnValue(true);
    const { req, res, next, status } = makeReqRes('good-key');

    await requirePublishableApiKey(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(status).not.toHaveBeenCalled();
  });
});
