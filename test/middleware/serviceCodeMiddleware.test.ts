import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { requireServiceCode } from '../../src/middleware/serviceCodeMiddleware';

function makeReqRes(headerValue?: string | string[]) {
  const req = { headers: { 'service-code': headerValue } } as unknown as Request;

  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const res = { status, locals: {} } as unknown as Response;
  const next = vi.fn();

  return { req, res, next, status, json };
}

describe('requireServiceCode', () => {
  const originalServiceCodes = process.env.SERVICE_CODES;

  beforeEach(() => {
    process.env.SERVICE_CODES = 'booking,payment,dispatch';
  });

  afterEach(() => {
    process.env.SERVICE_CODES = originalServiceCodes;
  });

  it('calls next() and sets res.locals.serviceCode when the header matches an allowed code', () => {
    const { req, res, next } = makeReqRes('booking');

    requireServiceCode(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(res.locals.serviceCode).toBe('booking');
  });

  it('trims whitespace around the header value', () => {
    const { req, res, next } = makeReqRes('  payment  ');

    requireServiceCode(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(res.locals.serviceCode).toBe('payment');
  });

  it('uses the first value when the header is sent multiple times', () => {
    const { req, res, next } = makeReqRes(['dispatch', 'booking']);

    requireServiceCode(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(res.locals.serviceCode).toBe('dispatch');
  });

  it('returns 401 with INVALID_SERVICE_CODE when the header is missing', () => {
    const { req, res, next, status, json } = makeReqRes(undefined);

    requireServiceCode(req, res, next);

    expect(status).toHaveBeenCalledWith(401);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'INVALID_SERVICE_CODE' }));
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 401 when the header is an empty/whitespace string', () => {
    const { req, res, next, status } = makeReqRes('   ');

    requireServiceCode(req, res, next);

    expect(status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 401 when the code is not in the allowed list', () => {
    const { req, res, next, status, json } = makeReqRes('unknown-service');

    requireServiceCode(req, res, next);

    expect(status).toHaveBeenCalledWith(401);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'INVALID_SERVICE_CODE',
        message: 'Missing or invalid service-code header',
      }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects every request when SERVICE_CODES is unset', () => {
    delete process.env.SERVICE_CODES;
    const { req, res, next, status } = makeReqRes('booking');

    requireServiceCode(req, res, next);

    expect(status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });
});
