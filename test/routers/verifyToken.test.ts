import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/controller/verifyTokenController', () => ({
  VerifyTokenController: vi.fn().mockImplementation(function (this: Record<string, unknown>) {
    this.list = vi.fn();
  }),
}));

vi.mock('../../src/middleware/userMiddleware', () => ({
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

import router from '../../src/routers/verifyToken';
import { requireAuthForVerifyToken } from '../../src/middleware/userMiddleware';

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

describe('verifyToken router', () => {
  it('registers the verify-token route', () => {
    expect(routes()).toEqual([{ path: '/verify-token', methods: ['get'] }]);
  });

  it('answers verify-token from the cache before running auth', () => {
    expect(handlersOf('/verify-token', 'get').slice(0, 2)).toEqual([
      cacheHandlers.get('verify-token'),
      requireAuthForVerifyToken,
    ]);
  });
});
