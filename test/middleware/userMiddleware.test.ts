import { describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';

const hoisted = vi.hoisted(() => ({
  mockRepo: {
    create: vi.fn((x: unknown) => x),
    save: vi.fn(async (x: unknown) => x),
    findOne: vi.fn(),
    update: vi.fn(),
  },
}));

vi.mock('../../src/database/config', () => ({
  AppDataSource: { getRepository: vi.fn(() => hoisted.mockRepo) },
}));

import { requireAuth } from '../../src/middleware/userMiddleware';

function createReqRes(headers: Record<string, string> = {}) {
  const normalizedHeaders = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
  );
  const req = { headers: normalizedHeaders } as unknown as Request;

  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const res = { status } as unknown as Response;
  const next = vi.fn();

  return { req, res, json, status, next };
}

describe('requireAuth', () => {
  it('returns 401 when the Authorization header is missing', () => {
    const { req, res, next, status, json } = createReqRes();

    requireAuth(req, res, next);

    expect(status).toHaveBeenCalledWith(401);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'failure',
        message: 'Missing bearer token',
        error: expect.objectContaining({ code: 'INVALID_TOKEN', message: 'Missing bearer token' }),
        meta: expect.objectContaining({ timestamp: expect.any(String) }),
      }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 401 when the bearer token is invalid', () => {
    const { req, res, next, status, json } = createReqRes({
      authorization: 'Bearer not-a-real-token',
    });

    requireAuth(req, res, next);

    expect(status).toHaveBeenCalledWith(401);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'failure',
        message: 'Invalid or expired token',
        error: expect.objectContaining({ code: 'INVALID_TOKEN', message: 'Invalid or expired token' }),
        meta: expect.objectContaining({ timestamp: expect.any(String) }),
      }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it('attaches the decoded payload to req.auth and calls next() for a valid token', () => {
    const token = jwt.sign(
      { sub: 'user-1', deviceId: 'device-1', role: 'user', sessionId: 'session-1' },
      'test-jwt-secret',
    );
    const { req, res, next } = createReqRes({ authorization: `Bearer ${token}` });

    requireAuth(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.auth).toMatchObject({
      sub: 'user-1',
      deviceId: 'device-1',
      role: 'user',
      sessionId: 'session-1',
    });
  });
});
