import { describe, expect, it, vi } from 'vitest';
import type { Response } from 'express';

import { ApiResponse } from '../../src/utils/responseUtiles';

function makeRes() {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const res = { status } as unknown as Response;
  return { res, status, json };
}

describe('ApiResponse', () => {
  describe('success', () => {
    it('uses the default message, code, and status 200 when only data is given', () => {
      const { res, status, json } = makeRes();

      ApiResponse.success(res, { id: 1 });

      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith({
        status: 'success',
        message: 'Operation completed successfully',
        code: 'SUCCESS',
        data: { id: 1 },
      });
    });

    it('honors explicit message, code, and status code', () => {
      const { res, status, json } = makeRes();

      ApiResponse.success(res, { id: 2 }, 'Created', 'USER_CREATED', 201);

      expect(status).toHaveBeenCalledWith(201);
      expect(json).toHaveBeenCalledWith({
        status: 'success',
        message: 'Created',
        code: 'USER_CREATED',
        data: { id: 2 },
      });
    });
  });

  describe('failure', () => {
    it('defaults the status code to 400', () => {
      const { res, status, json } = makeRes();

      ApiResponse.failure(res, 'Bad input', 'BAD_INPUT');

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith({
        status: 'failure',
        message: 'Bad input',
        code: 'BAD_INPUT',
      });
    });

    it('honors an explicit status code', () => {
      const { res, status, json } = makeRes();

      ApiResponse.failure(res, 'Not found', 'NOT_FOUND', 404);

      expect(status).toHaveBeenCalledWith(404);
      expect(json).toHaveBeenCalledWith({
        status: 'failure',
        message: 'Not found',
        code: 'NOT_FOUND',
      });
    });
  });

  describe('error', () => {
    it('defaults the status code to 500 and omits details when not given', () => {
      const { res, status, json } = makeRes();

      ApiResponse.error(res, 'Unexpected failure', 'INTERNAL_ERROR');

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith({
        status: 'error',
        message: 'Unexpected failure',
        code: 'INTERNAL_ERROR',
        details: undefined,
      });
    });

    it('honors an explicit status code and includes details when given', () => {
      const { res, status, json } = makeRes();

      ApiResponse.error(res, 'Downstream timeout', 'GATEWAY_TIMEOUT', 504, { host: 'authentik' });

      expect(status).toHaveBeenCalledWith(504);
      expect(json).toHaveBeenCalledWith({
        status: 'error',
        message: 'Downstream timeout',
        code: 'GATEWAY_TIMEOUT',
        details: { host: 'authentik' },
      });
    });
  });
});
