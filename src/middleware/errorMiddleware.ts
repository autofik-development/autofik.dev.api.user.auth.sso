import { NextFunction, Request, Response } from 'express';
import { AuthError, ApiResponse, traceLogFields } from '../utils';

const SLOW_REQUEST_MS = Number(process.env.SLOW_REQUEST_MS || 1000);

// Route as declared (e.g. /api/user/vehicles/:id), never the raw URL: the URL
// carries ids, and query strings can carry codes or phone numbers.
function routeOf(req: Request): string {
  const pattern = req.route?.path;
  return typeof pattern === 'string' ? `${req.baseUrl}${pattern}` : req.baseUrl || 'unmatched';
}

function isKnownRoutePrefix(path: string): boolean {
  return path.startsWith('/api/') || path.startsWith('/webhook/');
}

// Logs what the response helpers don't: 4xx responses and slow requests.
// 5xx is already logged once by ApiResponse.error, so it is skipped here to
// avoid double lines. Health checks and non-API/webhook unmatched 404s
// (internet bot/scanner noise) are skipped unless slow.
export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    if (req.path === '/health') return;
    const status = res.statusCode;
    const ms = Number((process.hrtime.bigint() - started) / 1_000_000n);
    const isClientError = status >= 400 && status < 500;
    const isSlow = ms >= SLOW_REQUEST_MS;
    if (!isClientError && !isSlow) return;
    const route = routeOf(req);
    if (!isSlow && status === 404 && route === 'unmatched' && !isKnownRoutePrefix(req.path || '')) {
      return;
    }
    console.warn(isSlow ? '[request] slow' : '[request] client error', {
      method: req.method,
      route,
      status,
      ms,
      ...traceLogFields(),
    });
  });
  next();
}

export function notFoundHandler(_req: Request, res: Response): void {
  ApiResponse.failure(res, 'Route not found', 'NOT_FOUND', 404);
}

interface HttpishError extends Error {
  status?: number;
  statusCode?: number;
  type?: string;
}

// Last middleware: anything thrown or passed to next(err) outside a
// controller's own try/catch lands here. body-parser failures are the
// caller's fault (4xx); everything else is a 500 with a generic message so
// driver/SQL error text never reaches the client.
export function errorHandler(err: unknown, req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) {
    next(err);
    return;
  }

  if (err instanceof AuthError) {
    ApiResponse.failure(res, err.message, err.code, err.statusCode);
    return;
  }

  const e = (err ?? {}) as HttpishError;
  if (e.type === 'entity.parse.failed') {
    ApiResponse.failure(res, 'Malformed request body', 'INVALID_REQUEST_BODY', 400);
    return;
  }
  if (e.type === 'entity.too.large') {
    ApiResponse.failure(res, 'Request body too large', 'PAYLOAD_TOO_LARGE', 413);
    return;
  }

  // Name and route only: the message of an unexpected error can hold PII.
  console.error('[errorHandler] unhandled error', {
    name: e.name ?? typeof err,
    method: req.method,
    route: routeOf(req),
    ...traceLogFields(),
  });
  ApiResponse.error(
    res,
    'Internal server error',
    'INTERNAL_SERVER_ERROR',
    500,
    undefined,
    undefined,
    err,
  );
}
