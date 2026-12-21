import { describe, expect, it, vi } from 'vitest';

function makeController(methodNames: string[]) {
  return vi.fn().mockImplementation(function (this: Record<string, unknown>) {
    for (const name of methodNames) {
      this[name] = vi.fn();
    }
  });
}

vi.mock('../../src/controller', () => ({
  UserLoginController: makeController([
    'authStart',
    'authCallback',
    'requestTelegramOtp',
    'verifyTelegramOtp',
    'requestSmsOtp',
    'verifySmsOtp',
    'resendOtp',
    'refreshSession',
    'logout',
    'logoutAll',
    'backchannelLogout',
  ]),
  UserProfileController: makeController(['getProfile', 'updateProfile', 'updateProfileImage']),
  UserInfoController: makeController(['info']),
  UserVehicleController: makeController([
    'listVehicles',
    'createVehicle',
    'getVehicle',
    'updateVehicle',
    'deleteVehicle',
  ]),
  VerifyTokenController: makeController(['billingVerifyToken', 'billingVerifyProfile']),
  UserAccountController: makeController(['getAccountAge', 'deleteAccount']),
}));

vi.mock('../../src/middleware/userMiddleware', () => ({
  requireAuth: vi.fn((_req: unknown, _res: unknown, next: () => void) => next()),
  requireAuthForSetup: vi.fn((_req: unknown, _res: unknown, next: () => void) => next()),
  requireAuthForVerifyToken: vi.fn((_req: unknown, _res: unknown, next: () => void) => next()),
}));

// Each cache middleware is a distinct function, so a test can find it on a route.
const cacheHandlers = vi.hoisted(() => new Map<string, unknown>());
vi.mock('../../src/middleware/verifyCacheMiddleware', () => ({
  serveCachedVerify: vi.fn((endpoint: string) => {
    const middleware = (_req: unknown, _res: unknown, next: () => void) => next();
    cacheHandlers.set(endpoint, middleware);
    return middleware;
  }),
  invalidateVerifyCacheOnWrite: vi.fn((_req: unknown, _res: unknown, next: () => void) => next()),
  clearVerifyCacheAfter: vi.fn((_req: unknown, _res: unknown, next: () => void) => next()),
}));

import router from '../../src/routers/user';
import {
  requireAuth,
  requireAuthForSetup,
  requireAuthForVerifyToken,
} from '../../src/middleware/userMiddleware';

type RouteStack = {
  route?: { path: string; methods: Record<string, boolean>; stack: { handle: unknown }[] };
};

function handlersOf(path: string, method: string) {
  const layer = (router.stack as RouteStack[]).find(
    (l) => l.route?.path === path && l.route.methods[method],
  );
  return layer!.route!.stack.map((l) => l.handle);
}

type RouteLayer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
  };
};

function routes() {
  return (router.stack as RouteLayer[])
    .filter((layer) => layer.route)
    .map((layer) => ({
      path: layer.route!.path,
      methods: Object.keys(layer.route!.methods).filter((m) => layer.route!.methods[m]),
    }));
}

describe('user router', () => {
  it('registers all expected routes', () => {
    const registered = routes();

    expect(registered).toEqual([
      { path: '/auth/start', methods: ['get'] },
      { path: '/auth/callback', methods: ['get'] },
      { path: '/otp/request', methods: ['post'] },
      { path: '/otp/verify', methods: ['post'] },
      { path: '/otp/sms/request', methods: ['post'] },
      { path: '/otp/sms/verify', methods: ['post'] },
      { path: '/otp/resend', methods: ['post'] },
      { path: '/token/refresh', methods: ['post'] },
      { path: '/logout', methods: ['post'] },
      { path: '/logout/all', methods: ['post'] },
      { path: '/auth/logout', methods: ['post'] },
      { path: '/account/age', methods: ['get'] },
      { path: '/account/delete', methods: ['post'] },
      { path: '/verify-profile', methods: ['get'] },
      { path: '/info', methods: ['get'] },
      { path: '/profile', methods: ['put'] },
      { path: '/profile/image', methods: ['put'] },
      { path: '/vehicles', methods: ['get'] },
      { path: '/vehicles', methods: ['post'] },
      { path: '/vehicles/:id', methods: ['get'] },
      { path: '/vehicles/:id', methods: ['patch'] },
      { path: '/vehicles/:id', methods: ['delete'] },
      { path: '/billing/verify-token', methods: ['get'] },
      { path: '/billing/verify-profile', methods: ['get'] },
    ]);
  });

  it('requires authentication before returning account age', () => {
    expect(handlersOf('/account/age', 'get')[0]).toBe(requireAuth);
  });

  it('answers the verify routes from the cache before running auth', () => {
    expect(handlersOf('/verify-profile', 'get').slice(0, 2)).toEqual([
      cacheHandlers.get('verify-profile'),
      requireAuthForSetup,
    ]);
    expect(handlersOf('/billing/verify-profile', 'get').slice(0, 2)).toEqual([
      cacheHandlers.get('billing-verify-profile'),
      requireAuthForVerifyToken,
    ]);
    expect(handlersOf('/billing/verify-token', 'get').slice(0, 2)).toEqual([
      cacheHandlers.get('billing-verify-token'),
      requireAuthForVerifyToken,
    ]);
  });
});
