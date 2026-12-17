import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express, { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { languageMiddleware } from '../../src/middleware/languageMiddleware';
import {
  clearVerifyCacheAfter,
  invalidateVerifyCacheOnWrite,
  serveCachedVerify,
} from '../../src/middleware/verifyCacheMiddleware';
import { ApiResponse, invalidateVerifyCache, verifyCacheSize } from '../../src/utils';

const TOKEN_A = '11111111-1111-1111-1111-111111111111';
const TOKEN_B = '22222222-2222-2222-2222-222222222222';
const USERS: Record<string, string> = { [TOKEN_A]: 'user-a', [TOKEN_B]: 'user-b' };

// Stands in for the auth middleware + controller, the expensive part the
// cache must skip on a hit. `handlerStatus` lets a test make it reject.
const auth = vi.fn((req: Request, res: Response, next: NextFunction) => {
  const token = req.headers.authorization?.replace(/^Bearer /i, '') ?? '';
  const sub = USERS[token];
  if (!sub) return ApiResponse.failure(res, 'Invalid or expired token', 'INVALID_TOKEN', 401);
  req.auth = { sub, deviceId: 'd', role: 'user', sessionId: token } as Request['auth'];
  next();
});
let handlerStatus = 200;
let dataVersion = 1;
const handler = vi.fn((req: Request, res: Response) => {
  if (handlerStatus !== 200) {
    return ApiResponse.failure(res, 'user not complete profile', 'unauthorized', handlerStatus);
  }
  ApiResponse.success(res, { endpoint: req.path, user: req.auth!.sub, version: dataVersion });
});

function makeApp() {
  const app = express();
  app.use(languageMiddleware);
  const router = express.Router();
  router.use(invalidateVerifyCacheOnWrite);
  router.get('/verify-profile', serveCachedVerify('verify-profile'), auth, handler);
  router.get('/billing/verify-profile', serveCachedVerify('billing-verify-profile'), auth, handler);
  router.get('/billing/verify-token', serveCachedVerify('billing-verify-token'), auth, handler);
  router.put('/profile', auth, (_req, res) => {
    dataVersion++;
    res.json({ status: 'success' });
  });
  router.post('/auth/logout', clearVerifyCacheAfter, (_req, res) => {
    res.json({ status: 'success' });
  });
  // Mounted after the first router, as verifyTokenRouter is in app.ts.
  const verifyTokenRouter = express.Router();
  verifyTokenRouter.get('/verify-token', serveCachedVerify('verify-token'), auth, handler);
  app.use('/api/user', router, verifyTokenRouter);
  return app;
}

const call = (
  app: express.Express,
  path = '/verify-profile',
  token = TOKEN_A,
  serviceCode = 'svc',
  lang = 'en',
) =>
  request(app)
    .get(`/api/user${path}`)
    .set('Authorization', `Bearer ${token}`)
    .set('service-code', serviceCode)
    .set('x-lang', lang);

describe('verify cache middleware', () => {
  let app: express.Express;

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.VERIFY_CACHE_TTL_SECONDS;
    delete process.env.VERIFY_CACHE_ENDPOINTS;
    invalidateVerifyCache();
    handlerStatus = 200;
    dataVersion = 1;
    app = makeApp();
  });

  afterEach(() => {
    delete process.env.VERIFY_CACHE_TTL_SECONDS;
    delete process.env.VERIFY_CACHE_ENDPOINTS;
  });

  it.each(['/verify-profile', '/verify-token', '/billing/verify-profile', '/billing/verify-token'])(
    'answers a repeat call to %s from memory with the same response',
    async (path) => {
      const first = await call(app, path);
      const second = await call(app, path);

      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      expect(second.body).toEqual(first.body);
      expect(second.headers['content-type']).toBe(first.headers['content-type']);
      expect(auth).toHaveBeenCalledTimes(1);
      expect(handler).toHaveBeenCalledTimes(1);
    },
  );

  it('never answers one endpoint with another endpoint’s cached response', async () => {
    const paths = [
      '/verify-profile',
      '/verify-token',
      '/billing/verify-profile',
      '/billing/verify-token',
    ];
    for (const path of paths) {
      const res = await call(app, path);
      expect(res.body.data.endpoint).toBe(path);
    }
    expect(handler).toHaveBeenCalledTimes(paths.length);
  });

  it('caches separately per token, service code and language', async () => {
    await call(app);
    await call(app, '/verify-profile', TOKEN_B);
    await call(app, '/verify-profile', TOKEN_A, 'other-svc');
    await call(app, '/verify-profile', TOKEN_A, 'svc', 'km');

    expect(handler).toHaveBeenCalledTimes(4);
  });

  it('never replays a rejection', async () => {
    handlerStatus = 401;
    await call(app);
    await call(app);

    expect(handler).toHaveBeenCalledTimes(2);
    expect(verifyCacheSize()).toBe(0);
  });

  it('never caches a call with a bad token', async () => {
    const res = await call(app, '/verify-profile', 'not-a-known-token');

    expect(res.status).toBe(401);
    expect(verifyCacheSize()).toBe(0);
  });

  it('skips the cache when the service-code header is missing', async () => {
    await request(app).get('/api/user/verify-token').set('Authorization', `Bearer ${TOKEN_A}`);

    expect(verifyCacheSize()).toBe(0);
  });

  it('does nothing when the cache is turned off', async () => {
    process.env.VERIFY_CACHE_TTL_SECONDS = '0';
    await call(app);
    await call(app);

    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('leaves endpoints missing from VERIFY_CACHE_ENDPOINTS uncached', async () => {
    process.env.VERIFY_CACHE_ENDPOINTS = 'verify-profile,verify-token';

    await call(app, '/billing/verify-profile');
    await call(app, '/billing/verify-profile');
    await call(app, '/billing/verify-token');
    await call(app, '/billing/verify-token');
    await call(app, '/verify-profile');
    await call(app, '/verify-profile');

    expect(handler).toHaveBeenCalledTimes(5);
    expect(verifyCacheSize()).toBe(1);
  });

  it("shows a user's own write on every endpoint at once, and leaves other users cached", async () => {
    await call(app, '/verify-profile', TOKEN_A);
    await call(app, '/verify-token', TOKEN_A);
    await call(app, '/verify-profile', TOKEN_B);

    await request(app).put('/api/user/profile').set('Authorization', `Bearer ${TOKEN_A}`);
    const profile = await call(app, '/verify-profile', TOKEN_A);
    const verifyToken = await call(app, '/verify-token', TOKEN_A);
    await call(app, '/verify-profile', TOKEN_B);

    expect(profile.body.data.version).toBe(2);
    expect(verifyToken.body.data.version).toBe(2);
    expect(handler).toHaveBeenCalledTimes(5);
  });

  it('drops every cached response after a back-channel logout', async () => {
    await call(app, '/verify-profile', TOKEN_A);
    await call(app, '/billing/verify-profile', TOKEN_B);

    await request(app).post('/api/user/auth/logout');

    expect(verifyCacheSize()).toBe(0);
  });
});
