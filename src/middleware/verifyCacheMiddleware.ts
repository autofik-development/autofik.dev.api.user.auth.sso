import { NextFunction, Request, Response } from 'express';
import { Language } from '../enum';
import {
  VerifyCacheEndpoint,
  cacheVerify,
  getCachedVerify,
  invalidateVerifyCache,
  verifyCacheEnabledFor,
  verifyCacheEpoch,
  verifyCacheKey,
  verifyCacheTtlMs,
  setEndUserAttributes,
} from '../utils';

// Runs before the auth middleware of a cached endpoint. On a hit it answers
// from memory, skipping token verification, Redis and Postgres: the key is
// the hash of the exact token string that passed all of those within the TTL.
// On a miss it lets the request through and stores the response if it is a
// 200 for an authenticated user. See verifyCacheUtiles for the trade-off.
export function serveCachedVerify(endpoint: VerifyCacheEndpoint) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!verifyCacheTtlMs() || !verifyCacheEnabledFor(endpoint)) return next();

    const token = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
    const header = req.headers['service-code'];
    const serviceCode = typeof header === 'string' ? header.trim() : '';
    if (!token || !serviceCode) return next();

    const key = verifyCacheKey(endpoint, token, res.locals.lang ?? Language.EN, serviceCode);
    const hit = getCachedVerify(key);
    if (hit) {
      setEndUserAttributes('user', hit.userId);
      res.status(200).json(hit.body);
      return;
    }

    const startedEpoch = verifyCacheEpoch();
    const json = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (res.statusCode === 200 && req.auth) {
        cacheVerify(key, token, req.auth.sub, body, startedEpoch);
      }
      return json(body);
    }) as Response['json'];
    next();
  };
}

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Router-wide: after any write by an authenticated user (logout, token
// refresh, profile, vehicle or account change), drops that user's cached
// responses on this pod, so they see the change at once here.
export function invalidateVerifyCacheOnWrite(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (!READ_METHODS.has(req.method)) {
    res.on('finish', () => {
      if (req.auth) invalidateVerifyCache(req.auth.sub);
    });
  }
  next();
}

// For writes that end sessions without an authenticated caller to name the
// user (Authentik back-channel logout): drops every cached response on this
// pod. Rare, so the lost cache costs little.
export function clearVerifyCacheAfter(_req: Request, res: Response, next: NextFunction): void {
  res.on('finish', () => invalidateVerifyCache());
  next();
}
