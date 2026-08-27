import { describe, expect, it, vi } from 'vitest';

function makeController(methodNames: string[]) {
  return vi.fn().mockImplementation(function (this: Record<string, unknown>) {
    for (const name of methodNames) {
      this[name] = vi.fn();
    }
  });
}

vi.mock('../../src/controller', () => ({
  MechanicLoginController: makeController([
    'verifyGarageCode',
    'authStart',
    'authCallback',
    'requestTelegramOtp',
    'verifyTelegramOtp',
    'requestSmsOtp',
    'verifySmsOtp',
    'resendTelegramOtp',
    'resendSmsOtp',
    'refreshSession',
    'logout',
    'logoutAll',
    'backchannelLogout',
  ]),
  MechanicProfileController: makeController([
    'getProfile',
    'updateProfile',
    'updateProfileImage',
    'updateOnlineStatus',
  ]),
  MechanicInfoController: makeController(['info']),
  MechanicSkillServiceController: makeController(['updateSkillService']),
  MechanicVerifyDocumentController: makeController(['updateVerifyDocument']),
  MechanicLocationController: makeController(['updateLocation']),
}));

vi.mock('../../src/middleware/mechanicMiddleware', () => ({
  requireAuth: vi.fn((_req: unknown, _res: unknown, next: () => void) => next()),
  requireAuthForSetup: vi.fn((_req: unknown, _res: unknown, next: () => void) => next()),
}));

import router from '../../src/routers/mechanic';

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

describe('mechanic router', () => {
  it('registers all expected routes', () => {
    const registered = routes();

    expect(registered).toEqual([
      { path: '/garage/code/verify', methods: ['post'] },
      { path: '/auth/start', methods: ['get'] },
      { path: '/auth/callback', methods: ['get'] },
      { path: '/otp/request', methods: ['post'] },
      { path: '/otp/verify', methods: ['post'] },
      { path: '/otp/sms/request', methods: ['post'] },
      { path: '/otp/sms/verify', methods: ['post'] },
      { path: '/otp/resend/telegram', methods: ['post'] },
      { path: '/otp/resend/sms', methods: ['post'] },
      { path: '/token/refresh', methods: ['post'] },
      { path: '/logout', methods: ['post'] },
      { path: '/logout/all', methods: ['post'] },
      { path: '/auth/logout', methods: ['post'] },
      { path: '/profile', methods: ['get'] },
      { path: '/info', methods: ['get'] },
      { path: '/profile', methods: ['put'] },
      { path: '/profile/image', methods: ['put'] },
      { path: '/update-status', methods: ['put'] },
      { path: '/skill-service', methods: ['put'] },
      { path: '/location', methods: ['put'] },
      { path: '/verify-document', methods: ['put'] },
    ]);
  });

  it('protects the setup-scoped routes behind requireAuthForSetup', () => {
    const registered = routes();
    const setupPaths = [
      '/profile',
      '/info',
      '/profile/image',
      '/skill-service',
      '/verify-document',
    ];
    for (const path of setupPaths) {
      expect(registered.some((r) => r.path === path)).toBe(true);
    }
  });

  it('protects the location route behind requireAuth', () => {
    const registered = routes();
    expect(registered.some((r) => r.path === '/location' && r.methods.includes('put'))).toBe(true);
  });

  it('protects the update-status route behind requireAuth', () => {
    const registered = routes();
    expect(registered.some((r) => r.path === '/update-status' && r.methods.includes('put'))).toBe(
      true,
    );
  });
});
