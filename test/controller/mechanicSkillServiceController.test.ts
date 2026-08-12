import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const hoisted = vi.hoisted(() => ({
  mockUpdateSkillService: vi.fn(async (): Promise<any> => ({
    id: 'skill-123',
    mechanicId: 'mechanic-123',
    skillTag: ['engine_repair'],
    vehicleSpecializations: ['sedan'],
    serviceRadiusKm: 50,
  })),
  mockEnsureVerificationRecord: vi.fn(async (): Promise<boolean> => true),
  mockUpdateProfileVerify: vi.fn(async (): Promise<void> => undefined),
}));

vi.mock('../../src/services/mechanicSkillService', () => ({
  MechanicSkillServiceService: vi.fn().mockImplementation(function () {
    return {
      updateSkillService: hoisted.mockUpdateSkillService,
    };
  }),
}));

vi.mock('../../src/services/mechanicProfileService', () => ({
  MechanicProfileService: vi.fn().mockImplementation(function () {
    return {
      ensureVerificationRecord: hoisted.mockEnsureVerificationRecord,
    };
  }),
}));

vi.mock('../../src/services/mechanicSessionService', () => ({
  MechanicSessionServiceUtiles: vi.fn().mockImplementation(function () {
    return {
      updateProfileVerify: hoisted.mockUpdateProfileVerify,
    };
  }),
}));

vi.mock('../../src/utils', () => ({
  AuthError: class AuthError extends Error {
    constructor(public code: string, public statusCode: number, message: string) {
      super(message);
    }
  },
  ApiResponse: {
    success: vi.fn((res: Response, data: unknown, _msg: string, code: string) =>
      res.status(200).json({ status: 'success', code, data }),
    ),
    failure: vi.fn((res: Response, message: string, code: string, status: number) =>
      res.status(status).json({ status: 'failure', message, code }),
    ),
    error: vi.fn((res: Response, message: string, code: string, status: number) =>
      res.status(status).json({ status: 'error', message, code }),
    ),
  },
}));

import { MechanicSkillServiceController } from '../../src/controller/mechanicSkillServiceController';

function makeRes() {
  const json = vi.fn();
  const end = vi.fn();
  const status = vi.fn(() => ({ json, end }));
  const set = vi.fn();
  return { res: { status, set } as unknown as Response, status, json, end, set };
}

describe('MechanicSkillServiceController', () => {
  beforeEach(() => vi.clearAllMocks());

  describe('updateSkillService', () => {
    it('updates skill tags only', async () => {
      const controller = new MechanicSkillServiceController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body: { skill_tag: ['engine_repair', 'brake_service'] },
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.updateSkillService(req, res);

      expect(hoisted.mockUpdateSkillService).toHaveBeenCalledWith('mechanic-123', {
        skillTag: ['engine_repair', 'brake_service'],
      });
      expect(hoisted.mockEnsureVerificationRecord).toHaveBeenCalledWith('mechanic-123');
      expect(hoisted.mockUpdateProfileVerify).toHaveBeenCalledWith('session-123', true);
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'SKILL_SERVICE_UPDATE_SUCCESS' }),
      );
    });

    it('updates vehicle specializations only', async () => {
      const controller = new MechanicSkillServiceController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body: { vehicle_specializations: ['sedan', 'suv'] },
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.updateSkillService(req, res);

      expect(hoisted.mockUpdateSkillService).toHaveBeenCalledWith('mechanic-123', {
        vehicleSpecializations: ['sedan', 'suv'],
      });
      expect(status).toHaveBeenCalledWith(200);
    });

    it('updates service radius only when valid', async () => {
      const controller = new MechanicSkillServiceController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body: { service_radius_km: 100 },
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.updateSkillService(req, res);

      expect(hoisted.mockUpdateSkillService).toHaveBeenCalledWith('mechanic-123', {
        serviceRadiusKm: 100,
      });
      expect(status).toHaveBeenCalledWith(200);
    });

    it('ignores invalid service radius values', async () => {
      const controller = new MechanicSkillServiceController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body: { service_radius_km: -5 },
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.updateSkillService(req, res);

      expect(hoisted.mockUpdateSkillService).toHaveBeenCalledWith('mechanic-123', {});
      expect(status).toHaveBeenCalledWith(200);
    });

    it('updates all fields together', async () => {
      const controller = new MechanicSkillServiceController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body: {
          skill_tag: ['engine_repair'],
          vehicle_specializations: ['truck'],
          service_radius_km: 75,
        },
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.updateSkillService(req, res);

      expect(hoisted.mockUpdateSkillService).toHaveBeenCalledWith('mechanic-123', {
        skillTag: ['engine_repair'],
        vehicleSpecializations: ['truck'],
        serviceRadiusKm: 75,
      });
      expect(status).toHaveBeenCalledWith(200);
    });

    it('ignores non-array skill_tag and vehicle_specializations', async () => {
      const controller = new MechanicSkillServiceController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body: {
          skill_tag: 'not-an-array',
          vehicle_specializations: null,
          service_radius_km: 50,
        },
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.updateSkillService(req, res);

      expect(hoisted.mockUpdateSkillService).toHaveBeenCalledWith('mechanic-123', {
        serviceRadiusKm: 50,
      });
      expect(status).toHaveBeenCalledWith(200);
    });
  });
});
