import { Request, Response } from 'express';
import { UserGender } from '../enum';
import { UserOtpService, UserService } from '../services';
import {
  AuthentikServiceUtiles,
  SessionServiceUtiles,
  AuthError,
  ErrorCodeUtiles,
  ApiResponse,
} from '../utils';

export class UserProfileController {
  private otpService = new UserOtpService();
  private userService = new UserService();
  private authentikService = new AuthentikServiceUtiles();
  private sessionService = new SessionServiceUtiles();

  constructor() {
    this.updateProfile = this.updateProfile.bind(this);
    this.getProfile = this.getProfile.bind(this);
    this.updateProfileJson = this.updateProfileJson.bind(this);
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
    return {
      ...profile,
      dob: fmt(profile.dob, true),
      createdAt: fmt(profile.createdAt),
      updatedAt: fmt(profile.updatedAt),
    };
  }

  private handleError(res: Response, err: unknown) {
    if (err instanceof AuthError) {
      return ApiResponse.failure(res, err.message, err.code, err.statusCode);
    }
    console.error(err);
    return ApiResponse.error(
      res,
      err instanceof Error ? err.message : 'Internal server error',
      'INTERNAL_SERVER_ERROR',
      500,
    );
  }

  async getProfile(req: Request, res: Response) {
    try {
      const auth = req.auth;

      if (!auth) {
        return ApiResponse.failure(
          res,
          ErrorCodeUtiles.INVALID_TOKEN.message,
          ErrorCodeUtiles.INVALID_TOKEN.code,
          401,
        );
      }

      const user = await this.userService.findById(auth.sub);

      if (!user) {
        return ApiResponse.failure(res, 'User not found', 'USER_NOT_FOUND', 404);
      }

      const profile = await this.userService.getProfile(auth.sub);

      return ApiResponse.success(
        res,
        {
          user: {
            id: user.id,
            phoneNumber: user.phoneNumber,
            profile: this.formatProfile(profile),
          },
        },
        'Profile retrieved successfully',
        'PROFILE_GET_SUCCESS',
      );
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async updateProfileJson(req: Request, res: Response) {
    try {
      const auth = req.auth;

      if (!auth) {
        return ApiResponse.failure(
          res,
          ErrorCodeUtiles.INVALID_TOKEN.message,
          ErrorCodeUtiles.INVALID_TOKEN.code,
          401,
        );
      }

      const { username, gender, dob, profileImage } = req.body || {};
      const uploadedFile = (req as any).file as Express.Multer.File | undefined;

      const genderValue =
        typeof gender === 'string' && Object.values(UserGender).includes(gender as UserGender)
          ? (gender as UserGender)
          : undefined;

      let finalProfileImage =
        profileImage !== undefined && profileImage !== null && profileImage !== ''
          ? String(profileImage)
          : undefined;

      if (uploadedFile) {
        try {
          finalProfileImage = await this.userService.uploadProfileImage(
            auth.sub,
            uploadedFile.buffer,
            uploadedFile.mimetype,
            uploadedFile.originalname,
          );
        } catch (uploadErr) {
          console.error('[updateProfileJson] Minio upload failed:', uploadErr);
          return ApiResponse.error(
            res,
            uploadErr instanceof Error ? uploadErr.message : 'Failed to upload profile image',
            'UPLOAD_ERROR',
            500,
          );
        }
      }

      const profile = await this.userService.updateProfile(auth.sub, {
        username: username ? String(username) : undefined,
        profileImage: finalProfileImage,
        gender: genderValue,
        dob: dob ? new Date(dob) : undefined,
      });

      const user = await this.userService.findById(auth.sub);

      if (user?.authentikUserId) {
        try {
          await this.authentikService.setProfileVerified(user.authentikUserId);
        } catch (err) {
          console.error(
            '[updateProfile] setProfileVerified failed:',
            err instanceof Error ? err.message : err,
          );
        }
        const groupName = user.role || 'user';
        await this.authentikService
          .assignRoleGroup(user.authentikUserId, groupName)
          .catch((err) => {
            console.warn(
              '[updateProfile] assignRoleGroup failed for group',
              groupName,
              ':',
              err instanceof Error ? err.message : err,
            );
          });
      }

      const isNowVerified = await this.userService.ensureVerificationRecord(auth.sub);

      await this.otpService.clearSetupToken(auth.sub);
      await this.sessionService.updateProfileVerify(auth.sessionId, isNowVerified);

      let accessToken: string | undefined;
      let accessTokenExpiresAt: Date | undefined;
      const session = await this.sessionService.findById(auth.sessionId);
      if (session?.refreshToken) {
        try {
          const minted = await this.authentikService.refreshOAuthToken(session.refreshToken);
          accessToken = minted.accessToken;
          accessTokenExpiresAt = new Date(Date.now() + minted.expiresIn * 1000);
          await this.sessionService.updateRefreshToken(auth.sessionId, minted.refreshToken);
        } catch {}
      }

      return ApiResponse.success(
        res,
        {
          user: {
            id: user?.id,
            phoneNumber: user?.phoneNumber,
            profile: this.formatProfile(profile),
          },
          ...(accessToken ? { accessToken, accessTokenExpiresAt } : {}),
          refreshToken: auth.sessionId,
        },
        'Profile updated successfully',
        'PROFILE_UPDATE_SUCCESS',
      );
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async updateProfile(req: Request, res: Response) {
    try {
      const auth = req.auth;

      if (!auth) {
        return ApiResponse.failure(
          res,
          ErrorCodeUtiles.INVALID_TOKEN.message,
          ErrorCodeUtiles.INVALID_TOKEN.code,
          401,
        );
      }

      const { username, gender, dob, profileImage } = req.body || {};
      const uploadedFile = (req as any).file as Express.Multer.File | undefined;

      const genderValue =
        typeof gender === 'string' && Object.values(UserGender).includes(gender as UserGender)
          ? (gender as UserGender)
          : undefined;

      let finalProfileImage =
        profileImage !== undefined && profileImage !== null && profileImage !== ''
          ? String(profileImage)
          : undefined;

      if (uploadedFile) {
        try {
          finalProfileImage = await this.userService.uploadProfileImage(
            auth.sub,
            uploadedFile.buffer,
            uploadedFile.mimetype,
            uploadedFile.originalname,
          );
        } catch (uploadErr) {
          console.error('[updateProfile] Minio upload failed:', uploadErr);
          return ApiResponse.error(
            res,
            uploadErr instanceof Error ? uploadErr.message : 'Failed to upload profile image',
            'UPLOAD_ERROR',
            500,
          );
        }
      }

      const profile = await this.userService.updateProfile(auth.sub, {
        username: username ? String(username) : undefined,
        profileImage: finalProfileImage,
        gender: genderValue,
        dob: dob ? new Date(dob) : undefined,
      });

      const user = await this.userService.findById(auth.sub);

      if (user?.authentikUserId) {
        try {
          await this.authentikService.setProfileVerified(user.authentikUserId);
        } catch (err) {
          console.error(
            '[updateProfile] setProfileVerified failed:',
            err instanceof Error ? err.message : err,
          );
        }
        const groupName = user.role || 'user';
        await this.authentikService
          .assignRoleGroup(user.authentikUserId, groupName)
          .catch((err) => {
            console.warn(
              '[updateProfile] assignRoleGroup failed for group',
              groupName,
              ':',
              err instanceof Error ? err.message : err,
            );
          });
      }

      const isNowVerified = await this.userService.ensureVerificationRecord(auth.sub);

      await this.otpService.clearSetupToken(auth.sub);
      await this.sessionService.updateProfileVerify(auth.sessionId, isNowVerified);

      let accessToken: string | undefined;
      let accessTokenExpiresAt: Date | undefined;
      const session = await this.sessionService.findById(auth.sessionId);
      if (session?.refreshToken) {
        try {
          const minted = await this.authentikService.refreshOAuthToken(session.refreshToken);
          accessToken = minted.accessToken;
          accessTokenExpiresAt = new Date(Date.now() + minted.expiresIn * 1000);
          await this.sessionService.updateRefreshToken(auth.sessionId, minted.refreshToken);
        } catch {}
      }

      return ApiResponse.success(
        res,
        {
          user: {
            id: user?.id,
            phoneNumber: user?.phoneNumber,
            profile: this.formatProfile(profile),
          },
          ...(accessToken ? { accessToken, accessTokenExpiresAt } : {}),
          refreshToken: auth.sessionId,
        },
        'Profile updated successfully',
        'PROFILE_UPDATE_SUCCESS',
      );
    } catch (err) {
      return this.handleError(res, err);
    }
  }
}
