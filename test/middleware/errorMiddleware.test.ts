import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import { EventEmitter } from 'events';
import { AuthError } from '../../src/utils/errorsUtiles';
import { errorHandler, notFoundHandler, requestLogger } from '../../src/middleware/errorMiddleware';

function makeRes(statusCode = 200) {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const emitter = new EventEmitter();
  const res = Object.assign(emitter, { status, statusCode, headersSent: false, locals: {} });
  return { res: res as unknown as Response, status, json, emitter };
}

const req = {
  method: 'GET',
  path: '/api/user/info',
  baseUrl: '/api/user',
  route: { path: '/info' },
} as unknown as Request;

describe('notFoundHandler', () => {
  it('answers unknown routes with a JSON 404', () => {
    const { res, status, json } = makeRes();
    notFoundHandler(req, res);
    expect(status).toHaveBeenCalledWith(404);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'NOT_FOUND' }));
  });
});

describe('errorHandler', () => {
  let errSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => errSpy.mockRestore());

  it('maps AuthError to its own status and code', () => {
    const { res, status, json } = makeRes();
    errorHandler(new AuthError('NOPE', 403, 'forbidden'), req, res, vi.fn());
    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'NOPE' }));
  });

  it('maps malformed JSON to 400', () => {
    const { res, status, json } = makeRes();
    errorHandler(
      Object.assign(new SyntaxError('x'), { type: 'entity.parse.failed' }),
      req,
      res,
      vi.fn(),
    );
    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'INVALID_REQUEST_BODY' }));
  });

  it('maps an oversized body to 413', () => {
    const { res, status } = makeRes();
    errorHandler(Object.assign(new Error('x'), { type: 'entity.too.large' }), req, res, vi.fn());
    expect(status).toHaveBeenCalledWith(413);
  });

  it('hides the message of unexpected errors from the client and the log', () => {
    const { res, status, json } = makeRes();
    errorHandler(
      new Error('relation "users" does not exist, phone +85512345678'),
      req,
      res,
      vi.fn(),
    );
    expect(status).toHaveBeenCalledWith(500);
    const body = JSON.stringify(json.mock.calls[0][0]);
    expect(body).not.toContain('relation');
    expect(body).toContain('Internal server error');
    const logged = JSON.stringify(errSpy.mock.calls);
    expect(logged).not.toContain('85512345678');
    expect(logged).toContain('/api/user/info');
  });

  it('delegates when headers were already sent', () => {
    const { res } = makeRes();
    (res as unknown as { headersSent: boolean }).headersSent = true;
    const next = vi.fn() as unknown as NextFunction;
    const err = new Error('late');
    errorHandler(err, req, res, next);
    expect(next).toHaveBeenCalledWith(err);
  });
});

describe('requestLogger', () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => warnSpy.mockRestore());

  it('logs 4xx responses with the route pattern, not the URL', () => {
    const { res, emitter } = makeRes(401);
    const next = vi.fn();
    requestLogger(req, res, next);
    emitter.emit('finish');
    expect(next).toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      '[request] client error',
      expect.objectContaining({ route: '/api/user/info', status: 401 }),
    );
  });

  it('stays quiet for fast successful requests', () => {
    const { res, emitter } = makeRes(200);
    requestLogger(req, res, vi.fn());
    emitter.emit('finish');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('skips /health', () => {
    const { res, emitter } = makeRes(503);
    requestLogger({ ...req, path: '/health' } as Request, res, vi.fn());
    emitter.emit('finish');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('skips fast unmatched 404 probes outside /api/ and /webhook/', () => {
    const { res, emitter } = makeRes(404);
    requestLogger(
      { method: 'GET', path: '/.env', baseUrl: '' } as unknown as Request,
      res,
      vi.fn(),
    );
    emitter.emit('finish');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('logs unmatched 404s under /api/ and /webhook/', () => {
    const { res, emitter } = makeRes(404);
    requestLogger(
      { method: 'GET', path: '/api/user/missing', baseUrl: '' } as unknown as Request,
      res,
      vi.fn(),
    );
    emitter.emit('finish');
    expect(warnSpy).toHaveBeenCalledWith(
      '[request] client error',
      expect.objectContaining({ route: 'unmatched', status: 404 }),
    );
  });
});
