export * from './authentikUtiles';
export * from './sessionUtiles';
export * from './errorsUtiles';

export function signBackendJwt(payload: Record<string, unknown>, expiresInSeconds = 3600): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('Missing JWT_SECRET');
  }
  return require('jsonwebtoken').sign(payload, secret, { expiresIn: expiresInSeconds });
}

export function verifyBackendJwt(token: string): Record<string, unknown> {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('Missing JWT_SECRET');
  }
  return require('jsonwebtoken').verify(token, secret) as Record<string, unknown>;
}
