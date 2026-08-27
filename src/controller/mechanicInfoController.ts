import { Request, Response } from 'express';
import {
  MechanicProfileService,
  MechanicSkillServiceService,
  MechanicVerifyDocumentService,
} from '../services';
import { ErrorCodeUtiles, ApiResponse } from '../utils';

export class MechanicInfoController {
  private profileService = new MechanicProfileService();
  private skillService = new MechanicSkillServiceService();
  private verifyDocumentService = new MechanicVerifyDocumentService();

  constructor() {
    this.info = this.info.bind(this);
  }

  private formatProfile(profile: Record<string, any> | null) {
    if (!profile) return null;
    const OFFSET_MS = 7 * 60 * 60 * 1000;
    const fmt = (d: Date | string | null | undefined, dateOnly = false) => {
      if (!d) return null;
      const date = d instanceof Date ? d : new Date(d);
      if (isNaN(date.getTime())) return null;
      const local = new Date(date.getTime() + OFFSET_MS);
      if (dateOnly) return local.toISOString().slice(0, 10);
      return local.toISOString().replace('T', ' ').slice(0, 19);
    };
    const {
      mechanicId: _mechanicId,
      createdAt: _createdAt,
      updatedAt: _updatedAt,
      ...rest
    } = profile;
    return {
      ...rest,
      dob: fmt(rest.dob, true),
    };
  }

  private formatSkillService(skillService: Record<string, any> | null) {
    if (!skillService) return null;
    const {
      mechanicId: _mechanicId,
      createdAt: _createdAt,
      updatedAt: _updatedAt,
      ...rest
    } = skillService;
    return rest;
  }

  private formatVerifyDocument(verifyDocument: Record<string, any> | null) {
    if (!verifyDocument) return null;
    const {
      mechanicId: _mechanicId,
      createdAt: _createdAt,
      updatedAt: _updatedAt,
      ...rest
    } = verifyDocument;
    return rest;
  }

  private handleError(res: Response, err: unknown, state: string) {
    console.error(err);
    return ApiResponse.error(
      res,
      err instanceof Error ? err.message : 'Internal server error',
      'INTERNAL_SERVER_ERROR',
      500,
      undefined,
      state,
    );
  }

  async info(req: Request, res: Response) {
    const state = 'mechanic_info_get';
    try {
      const auth = req.auth;

      if (!auth) {
        return ApiResponse.failure(
          res,
          ErrorCodeUtiles.INVALID_TOKEN.message,
          ErrorCodeUtiles.INVALID_TOKEN.code,
          401,
          state,
        );
      }

      const [mechanic, profile, skillService, verifyDocument] = await Promise.all([
        this.profileService.findById(auth.sub),
        this.profileService.getProfile(auth.sub),
        this.skillService.getSkillService(auth.sub),
        this.verifyDocumentService.getKyc(auth.sub),
      ]);

      if (!mechanic) {
        return ApiResponse.failure(res, 'Mechanic not found', 'MECHANIC_NOT_FOUND', 404, state);
      }

      return ApiResponse.success(
        res,
        {
          mechanic: {
            id: mechanic.id,
            phoneNumber: mechanic.phoneNumber,
            role: mechanic.role,
            mechanicType: mechanic.mechanicType,
            status: mechanic.status,
            referralCode: mechanic.referralCode,
            profile: this.formatProfile(profile),
            skillService: this.formatSkillService(skillService),
            verifyDocument: this.formatVerifyDocument(verifyDocument),
          },
        },
        'Profile verified successfully',
        'PROFILE_VERIFY_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }
}
