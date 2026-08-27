import { Request, Response } from 'express';
import {
  MechanicVerifyDocumentService,
  MechanicProfileService,
  MechanicSessionServiceUtiles,
} from '../services';
import { AuthError, ApiResponse } from '../utils';

export class MechanicVerifyDocumentController {
  private verifyDocumentService = new MechanicVerifyDocumentService();
  private profileService = new MechanicProfileService();
  private sessionService = new MechanicSessionServiceUtiles();

  constructor() {
    this.updateVerifyDocument = this.updateVerifyDocument.bind(this);
  }

  private handleError(res: Response, err: unknown, state: string) {
    if (err instanceof AuthError) {
      return ApiResponse.failure(res, err.message, err.code, err.statusCode, state);
    }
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

  private resolveDocumentType(type: string): 'selfie' | 'work-video' | 'national-id' | null {
    if (type === 'selfie' || type === 'work-video' || type === 'national-id') {
      return type;
    }
    return null;
  }

  private async processFile(
    mechanicId: string,
    file: Express.Multer.File,
    type: 'selfie' | 'work-video' | 'national-id',
  ): Promise<{ type: string; path: string } | null> {
    try {
      const filePath = await this.verifyDocumentService.uploadDocument(
        mechanicId,
        file.buffer,
        file.mimetype,
        file.originalname,
        type,
      );

      await this.verifyDocumentService.updateVerifyDocument(mechanicId, type, filePath);

      return { type, path: filePath };
    } catch (uploadErr) {
      console.error(`[updateVerifyDocument] Upload failed for ${type}:`, uploadErr);
      return null;
    }
  }

  async updateVerifyDocument(req: Request, res: Response) {
    const state = 'mechanic_verify_document_update';
    try {
      const auth = req.auth;

      const files = (req as any).files as Record<string, Express.Multer.File[]> | undefined;

      if (!files || Object.keys(files).length === 0) {
        return ApiResponse.failure(
          res,
          'At least one file is required',
          'VALIDATION_ERROR',
          400,
          state,
        );
      }

      const allowedFields = ['selfie', 'work-video', 'national-id'];
      const uploadPromises: Promise<{ type: string; path: string } | null>[] = [];

      for (const field of allowedFields) {
        const fieldFiles = files[field];
        if (fieldFiles && fieldFiles.length > 0) {
          const type = this.resolveDocumentType(field);
          if (type) {
            uploadPromises.push(this.processFile(auth!.sub, fieldFiles[0], type));
          }
        }
      }

      if (uploadPromises.length === 0) {
        return ApiResponse.failure(
          res,
          'No valid files provided. Allowed fields: selfie, work-video, national-id',
          'VALIDATION_ERROR',
          400,
          state,
        );
      }

      const results = await Promise.all(uploadPromises);
      const uploaded = results.filter((r): r is { type: string; path: string } => r !== null);

      if (uploaded.length === 0) {
        return ApiResponse.error(
          res,
          'Failed to upload all documents',
          'UPLOAD_ERROR',
          500,
          undefined,
          state,
        );
      }

      const isNowVerified = await this.profileService.ensureVerificationRecord(auth!.sub);
      await this.sessionService.updateProfileVerify(auth!.sessionId, isNowVerified);

      return ApiResponse.success(
        res,
        uploaded,
        'Verify documents updated successfully',
        'VERIFY_DOCUMENT_UPDATE_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }
}
