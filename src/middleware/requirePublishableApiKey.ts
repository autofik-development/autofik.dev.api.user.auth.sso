import { NextFunction, Request, Response } from 'express';
import { PublishableApiKeyService } from '../services/publishableApiKeyService';
import { ApiResponse } from '../utils';
import { ErrorCodeUtiles } from '../utils/errorsUtiles';

export async function requirePublishableApiKey(req: Request, res: Response, next: NextFunction): Promise<void> {
  const apiKey = req.header('x-publishable-api-key');
  if (!apiKey || typeof apiKey !== 'string' || apiKey.trim().length === 0) {
    return ApiResponse.failure(
      res,
      'Missing x-publishable-api-key header',
      ErrorCodeUtiles.INVALID_TOKEN.code,
      401,
    );
  }

  const isValid = PublishableApiKeyService.validate(apiKey);
  if (!isValid) {
    return ApiResponse.failure(
      res,
      'Invalid publishable API key',
      ErrorCodeUtiles.INVALID_TOKEN.code,
      401,
    );
  }

  next();
}
