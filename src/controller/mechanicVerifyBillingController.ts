import { MoreThan } from 'typeorm';
import { Request, Response } from 'express';
import { AppDataSource } from '../config';
import {
  Mechanic,
  MechanicVerifyOtp,
  MechanicVerifyProfile,
  MechanicVerifyToken,
} from '../entities';
import { TokenStatus } from '../enum';
import { ApiResponse, setEndUserAttributes } from '../utils';

interface VerifyBillingTokenResponse {
  uuid: string;
  deviceId: string;
  otpVerify: boolean;
  isLogout: boolean;
  mechanicId?: string;
  serviceCode?: string;
}

interface VerifyBillingProfileResponse {
  mechanic: {
    uuid: string;
    mechanicId?: string;
    role: string;
    mechanicType?: string;
    status: 'online' | 'offline';
    serviceCode?: string;
    kyc: 'approve';
    profile: 'verify';
  };
}

export class MechanicVerifyBillingController {
  constructor() {
    this.verifyToken = this.verifyToken.bind(this);
    this.verifyProfile = this.verifyProfile.bind(this);
  }

  private unauthorized(res: Response, state: string): void {
    ApiResponse.failure(res, 'Unauthorized', 'UNAUTHORIZED', 401, state);
  }

  private async findMechanic(mechanicId: string): Promise<Mechanic | null> {
    return await AppDataSource.getRepository(Mechanic).findOne({ where: { id: mechanicId } });
  }

  private async findLatestOtp(mechanicId: string): Promise<MechanicVerifyOtp | null> {
    return await AppDataSource.getRepository(MechanicVerifyOtp).findOne({
      where: { mechanicId },
      order: { updatedAt: 'DESC' },
    });
  }

  private async findLatestProfileVerification(
    mechanicId: string,
  ): Promise<MechanicVerifyProfile | null> {
    return await AppDataSource.getRepository(MechanicVerifyProfile).findOne({
      where: { mechanicId },
      order: { createdAt: 'DESC' },
    });
  }

  async verifyToken(req: Request, res: Response): Promise<void> {
    const state = 'mechanic_verify_token';
    try {
      const auth = req.auth;
      if (!auth?.sub || !auth.sessionId) {
        this.unauthorized(res, state);
        return;
      }

      setEndUserAttributes('mechanic', auth.sub);

      const tokenRepository = AppDataSource.getRepository(MechanicVerifyToken);
      const [currentToken, tokens, mechanic] = await Promise.all([
        tokenRepository.findOne({
          where: { id: auth.sessionId, mechanicId: auth.sub },
        }),
        tokenRepository.find({ where: { mechanicId: auth.sub } }),
        req.authMechanic ?? this.findMechanic(auth.sub),
      ]);

      // `otpVerified` is the session's materialized value from the
      // mechanic_verify_otp step. If an OTP row exists, use its latest value
      // as well so a stale or manually invalidated OTP cannot pass billing.
      const latestOtp = await this.findLatestOtp(auth.sub);
      const otpVerified = latestOtp?.verified ?? currentToken?.otpVerified ?? false;

      if (
        !currentToken ||
        !otpVerified ||
        !currentToken.otpVerified ||
        !tokens.length ||
        tokens.some((token) => !token.otpVerified) ||
        !mechanic
      ) {
        this.unauthorized(res, state);
        return;
      }

      const data: VerifyBillingTokenResponse[] = tokens.map((token) => ({
        uuid: token.mechanicId,
        deviceId: token.deviceId,
        otpVerify: token.otpVerified,
        isLogout: token.isLogout,
        mechanicId: mechanic.mechanicId,
        serviceCode: mechanic.serviceCode,
      }));

      ApiResponse.success(
        res,
        data,
        'Verify tokens billing successfully',
        'VERIFY_TOKEN_LIST_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      ApiResponse.error(
        res,
        err instanceof Error ? err.message : 'Internal server error',
        'INTERNAL_SERVER_ERROR',
        500,
        undefined,
        state,
      );
    }
  }

  async verifyProfile(req: Request, res: Response): Promise<void> {
    const state = 'mechanic_profile_get';
    try {
      const auth = req.auth;
      if (!auth?.sub || !auth.sessionId) {
        this.unauthorized(res, state);
        return;
      }

      setEndUserAttributes('mechanic', auth.sub);

      const tokenRepository = AppDataSource.getRepository(MechanicVerifyToken);
      const [token, latestOtp, profileVerification, mechanic] = await Promise.all([
        tokenRepository.findOne({
          where: {
            id: auth.sessionId,
            mechanicId: auth.sub,
            status: TokenStatus.SUCCESS,
            expiresAt: MoreThan(new Date()),
          },
        }),
        this.findLatestOtp(auth.sub),
        this.findLatestProfileVerification(auth.sub),
        req.authMechanic ?? this.findMechanic(auth.sub),
      ]);

      const otpVerified = latestOtp?.verified ?? token?.otpVerified ?? false;

      if (
        !token ||
        !token.otpVerified ||
        !otpVerified ||
        !profileVerification?.verified ||
        !mechanic
      ) {
        this.unauthorized(res, state);
        return;
      }

      const data: VerifyBillingProfileResponse = {
        mechanic: {
          uuid: mechanic.id,
          mechanicId: mechanic.mechanicId,
          role: mechanic.role,
          mechanicType: mechanic.mechanicType,
          status: mechanic.status,
          serviceCode: mechanic.serviceCode,
          kyc: 'approve',
          profile: 'verify',
        },
      };

      ApiResponse.success(
        res,
        data,
        'Profile retrieved successfully',
        'PROFILE_GET_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      ApiResponse.error(
        res,
        err instanceof Error ? err.message : 'Internal server error',
        'INTERNAL_SERVER_ERROR',
        500,
        undefined,
        state,
      );
    }
  }
}
