import { NextFunction, Request, Response } from 'express';
import multer from 'multer';

const MAX_FILE_SIZE = 5 * 1024 * 1024;

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
]);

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

export function handleUploadError(err: Error, _req: Request, res: Response, _next: NextFunction): void {
  const code = (err as multer.MulterError).code || 'UNEXPECTED_MULTER_ERROR';

  if (code === 'LIMIT_FILE_SIZE') {
    const sizeMB = (MAX_FILE_SIZE / (1024 * 1024)).toFixed(1);
    res.status(400).json({
      error: `Image too large. Maximum size is ${sizeMB}MB.`,
      code,
    });
    return;
  }

  if (code === 'LIMIT_FILE_COUNT') {
    res.status(400).json({
      error: 'Only one image file is allowed.',
      code,
    });
    return;
  }

  if (err.message && err.message.includes('Unsupported image type')) {
    res.status(400).json({
      error: err.message,
      code: 'UNSUPPORTED_IMAGE_TYPE',
    });
    return;
  }

  console.error('[uploadMiddleware] Unexpected error:', err);
  res.status(500).json({
    error: err.message || 'Internal server error',
    code: UNEXPECTED_ERROR,
  });
}
