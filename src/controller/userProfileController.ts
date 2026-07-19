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
    this.updateProfileImage = this.updateProfileImage.bind(this);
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
    const { id: _id, userId: _userId, ...rest } = profile;
    return {
      ...rest,
      dob: fmt(rest.dob, true),
      createdAt: fmt(rest.createdAt),
      updatedAt: fmt(rest.updatedAt),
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

  private async resolveAccessToken(sessionId?: string): Promise<{ accessToken?: string; accessTokenExpiresAt?: string }> {
    if (!sessionId) return {};
    const session = await this.sessionService.findById(sessionId);
    if (!session?.refreshToken) return {};
    try {
      const minted = await this.authentikService.refreshOAuthToken(session.refreshToken);
      const expiresInSeconds = minted.expiresIn ?? 30 * 60;
      const accessTokenExpiresAt = new Date(Date.now() + expiresInSeconds * 1000)
        .toISOString()
        .replace('T', ' ')
        .replace(/\.\d{3}Z$/, ' UTC');
      return { accessToken: minted.accessToken, accessTokenExpiresAt };
    } catch (err) {
      console.error('[resolveAccessToken] refreshOAuthToken failed:', err instanceof Error ? err.message : err);
      return {
        accessToken: undefined,
        accessTokenExpiresAt: undefined,
      };
    }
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
            referralCode: user.referralCode,
            userStatus: user.userStatus,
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

      const { username, gender, dob } = req.body || {};
      const uploadedFile = (req as any).file as Express.Multer.File | undefined;

      const genderValue =
        typeof gender === 'string' && Object.values(UserGender).includes(gender as UserGender)
          ? (gender as UserGender)
          : undefined;

      let profileImage: string | undefined;

      if (uploadedFile) {
        try {
          profileImage = await this.userService.uploadProfileImage(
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

      const updates: Record<string, unknown> = {};
      if (username) updates.username = String(username);
      if (profileImage) updates.profileImage = profileImage;
      if (genderValue) updates.gender = genderValue;
      if (dob) updates.dob = new Date(dob);
          
      const profile = await this.userService.updateProfile(auth.sub, updates);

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

      return ApiResponse.success(
        res,
        undefined,
        'Profile updated successfully',
        'PROFILE_UPDATE_SUCCESS',
      );
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async updateProfileImage(req: Request, res: Response) {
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

      const uploadedFile = (req as any).file as Express.Multer.File | undefined;

      if (!uploadedFile) {
        return ApiResponse.failure(res, 'image file is required', 'VALIDATION_ERROR', 400);
      }

      try {
        const profileImage = await this.userService.uploadProfileImage(
          auth.sub,
          uploadedFile.buffer,
          uploadedFile.mimetype,
          uploadedFile.originalname,
        );

        await this.userService.updateProfile(auth.sub, { profileImage });

        const user = await this.userService.findById(auth.sub);
        const profile = await this.userService.getProfile(auth.sub);

        if (user?.authentikUserId) {
          try {
            await this.authentikService.setProfileVerified(user.authentikUserId);
          } catch (err) {
            console.error(
              '[updateProfileImage] setProfileVerified failed:',
              err instanceof Error ? err.message : err,
            );
          }
          const groupName = user.role || 'user';
          await this.authentikService
            .assignRoleGroup(user.authentikUserId, groupName)
            .catch((err) => {
              console.warn(
                '[updateProfileImage] assignRoleGroup failed for group',
                groupName,
                ':',
                err instanceof Error ? err.message : err,
              );
            });
        }

        const isNowVerified = await this.userService.ensureVerificationRecord(auth.sub);

        await this.otpService.clearSetupToken(auth.sub);
        await this.sessionService.updateProfileVerify(auth.sessionId, isNowVerified);

        return ApiResponse.success(
          res,
          undefined,
          'Profile image updated successfully',
          'PROFILE_IMAGE_UPDATE_SUCCESS',
        );
      } catch (uploadErr) {
        console.error('[updateProfileImage] Minio upload failed:', uploadErr);
        return ApiResponse.error(
          res,
          uploadErr instanceof Error ? uploadErr.message : 'Failed to upload profile image',
          'UPLOAD_ERROR',
          500,
        );
      }
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async info(req: Request, res: Response) {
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

      const [user, profile] = await Promise.all([
        this.userService.findById(auth.sub),
        this.userService.getProfile(auth.sub),
      ]);

      if (!user) {
        return ApiResponse.failure(res, 'User not found', 'USER_NOT_FOUND', 404);
      }

      const { accessToken, accessTokenExpiresAt } = await this.resolveAccessToken(auth.sessionId);

      return ApiResponse.success(
        res,
        {
          user: {
            id: user.id,
            phoneNumber: user.phoneNumber,
            role: user.role,
            referralCode: user.referralCode,
            userStatus: user.userStatus,
            profile: this.formatProfile(profile),
          },
          accessToken,
          accessTokenExpiresAt,
        },
        'Profile verified successfully',
        'PROFILE_VERIFY_SUCCESS',
      );
    } catch (err) {
      return this.handleError(res, err);
    }
  }
}
