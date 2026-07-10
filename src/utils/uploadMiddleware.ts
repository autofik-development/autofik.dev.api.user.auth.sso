import { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { ApiResponse } from './responseUtiles';

const MAX_FILE_SIZE = 20 * 1024 * 1024;

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png']);

function validateFileType(mimetype: string): boolean {
  return ALLOWED_MIME_TYPES.has(mimetype.toLowerCase().trim());
}

const storage = multer.memoryStorage();

const fileFilter: multer.Options['fileFilter'] = (_req, file, cb) => {
  if (!validateFileType(file.mimetype)) {
    const error = new Error(
      `Unsupported image type: ${file.mimetype}. Allowed: ${[...ALLOWED_MIME_TYPES].join(', ')}`,
    );
    return cb(error);
  }

  cb(null, true);
};

export const profileImageUpload = multer({
  storage,
  limits: {
    fileSize: MAX_FILE_SIZE,
    files: 1,
  },
  fileFilter,
});

const LIMIT_ERROR = 'LIMIT_FILE_SIZE';
const UNEXPECTED_ERROR = 'UNEXPECTED_MULTER_ERROR';

export function handleUploadError(
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const code = (err as multer.MulterError).code || 'UNEXPECTED_MULTER_ERROR';

  if (code === LIMIT_ERROR) {
    const sizeMB = (MAX_FILE_SIZE / (1024 * 1024)).toFixed(1);
    ApiResponse.failure(res, `Image too large. Maximum size is ${sizeMB}MB.`, code, 400);
    return;
  }

  if (code === 'LIMIT_FILE_COUNT') {
    ApiResponse.failure(res, 'Only one image file is allowed.', code, 400);
    return;
  }

  if (err.message && err.message.includes('Unsupported image type')) {
    ApiResponse.failure(res, err.message, 'UNSUPPORTED_IMAGE_TYPE', 400);
    return;
  }

  console.error('[uploadMiddleware] Unexpected error:', err);
  ApiResponse.error(res, err.message || 'Internal server error', UNEXPECTED_ERROR, 500);
}
