import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const hoisted = vi.hoisted(() => {
  const tokenRepository = {
    findOne: vi.fn(),
    find: vi.fn(),
  };
  const otpRepository = { findOne: vi.fn() };
  const profileRepository = { findOne: vi.fn() };
  const mechanicRepository = { findOne: vi.fn() };

  return {
    tokenRepository,
    otpRepository,
    profileRepository,
    mechanicRepository,
    getRepository: vi.fn((entity: { name: string }) => {
      if (entity.name === 'MechanicVerifyToken') return tokenRepository;
      if (entity.name === 'MechanicVerifyOtp') return otpRepository;
      if (entity.name === 'MechanicVerifyProfile') return profileRepository;
      return mechanicRepository;
    }),
    setEndUserAttributes: vi.fn(),
  };
});

vi.mock('../../src/config', () => ({
  AppDataSource: { getRepository: hoisted.getRepository },
}));

vi.mock('../../src/utils', () => ({
  setEndUserAttributes: hoisted.setEndUserAttributes,
  ApiResponse: {
    success: vi.fn(
      (
        res: Response,
        data: unknown,
        message: string,
        code: string,
        status: number,
        state: string,
      ) => res.status(status).json({ status: 'success', message, code, state, data }),
    ),
    failure: vi.fn(
      (res: Response, message: string, code: string, status: number, state: string) =>
        res.status(status).json({ status: 'failure', message, code, state }),
    ),
    error: vi.fn(),
  },
}));

import { MechanicVerifyBillingController } from '../../src/controller/mechanicVerifyBillingController';

const MECHANIC_UUID = 'eae1ce9e-900e-474a-8c4f-11a653efff8a';
const SESSION_UUID = '4d7f0a7b-2bd4-49d7-9177-53e3f7a7d0d4';
const mechanic = {
  id: MECHANIC_UUID,
  mechanicId: '65777559',
  role: 'mechanic',
  mechanicType: 'freelance',
  status: 'online',
  serviceCode: 'autofik-mechanic',
};
const token = {
  id: SESSION_UUID,
  mechanicId: MECHANIC_UUID,
  deviceId: '91dfdbaa-f77e-447f-8156-d8b5148bf6f6',
  otpVerified: true,
  profileVerified: true,
  status: 'success',
  isLogout: false,
};

function makeRes() {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  return { res: { status, locals: {} } as unknown as Response, status, json };
}

function makeRequest() {
  return {
    auth: { sub: MECHANIC_UUID, sessionId: SESSION_UUID },
    authMechanic: mechanic,
  } as unknown as Request;
}

describe('MechanicVerifyBillingController', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.tokenRepository.findOne.mockResolvedValue(token);
    hoisted.tokenRepository.find.mockResolvedValue([token]);
    hoisted.otpRepository.findOne.mockResolvedValue(null);
    hoisted.profileRepository.findOne.mockResolvedValue({ verified: true });
    hoisted.mechanicRepository.findOne.mockResolvedValue(mechanic);
  });

  it('returns the billing token shape when OTP is verified', async () => {
    const { res, status, json } = makeRes();

    await new MechanicVerifyBillingController().verifyToken(makeRequest(), res);

    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({
      status: 'success',
      message: 'Verify tokens billing successfully',
      code: 'VERIFY_TOKEN_LIST_SUCCESS',
      state: 'mechanic_verify_token',
      data: [
        {
          uuid: MECHANIC_UUID,
          deviceId: token.deviceId,
          otpVerify: true,
          isLogout: false,
          mechanicId: '65777559',
          serviceCode: 'autofik-mechanic',
        },
      ],
    });
  });

  it('returns unauthorized when OTP verification is false', async () => {
    hoisted.tokenRepository.findOne.mockResolvedValue({ ...token, otpVerified: false });
    hoisted.tokenRepository.find.mockResolvedValue([{ ...token, otpVerified: false }]);
    const { res, status } = makeRes();

    await new MechanicVerifyBillingController().verifyToken(makeRequest(), res);

    expect(status).toHaveBeenCalledWith(401);
  });

  it('returns the requested billing profile after all three checks pass', async () => {
    const { res, status, json } = makeRes();

    await new MechanicVerifyBillingController().verifyProfile(makeRequest(), res);

    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({
      status: 'success',
      message: 'Profile retrieved successfully',
      code: 'PROFILE_GET_SUCCESS',
      state: 'mechanic_profile_get',
      data: {
        mechanic: {
          uuid: MECHANIC_UUID,
          mechanicId: '65777559',
          role: 'mechanic',
          mechanicType: 'freelance',
          status: 'online',
          serviceCode: 'autofik-mechanic',
          kyc: 'approve',
          profile: 'verify',
        },
      },
    });
  });

  it('returns unauthorized when the current token is not successful', async () => {
    hoisted.tokenRepository.findOne.mockResolvedValue(null);
    const { res, status } = makeRes();

    await new MechanicVerifyBillingController().verifyProfile(makeRequest(), res);

    expect(status).toHaveBeenCalledWith(401);
  });
});
