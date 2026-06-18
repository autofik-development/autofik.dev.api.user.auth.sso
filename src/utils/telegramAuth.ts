import crypto from 'crypto';
import { AuthError } from './errorsUtiles';

export type TelegramLoginPayload = Record<string, unknown> & {
  id?: string | number;
  auth_date?: string | number;
  hash?: string;
};

function toStringRecord(input: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(input)) {
    if (v === undefined || v === null) continue;
    out[k] = typeof v === 'string' ? v : String(v);
  }
  return out;
}

function timingSafeEqualHex(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex, 'hex');
  const b = Buffer.from(bHex, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Verifies Telegram Login Widget payload per Telegram docs.
 */
export function verifyTelegramLoginPayload(
  payload: TelegramLoginPayload,
  botToken: string,
  opts?: { maxAgeSeconds?: number; now?: Date },
): { ok: true; normalized: Record<string, string> } {
  if (!payload || typeof payload !== 'object') {
    throw new AuthError('TELEGRAM_INVALID_PAYLOAD', 400, 'Invalid Telegram payload');
  }

  const normalized = toStringRecord(payload as Record<string, unknown>);
  const hash = normalized.hash;
  if (!hash) {
    throw new AuthError('TELEGRAM_MISSING_HASH', 400, 'Telegram payload missing hash');
  }

  const authDateSeconds = Number(normalized.auth_date);
  if (!Number.isFinite(authDateSeconds)) {
    throw new AuthError('TELEGRAM_MISSING_AUTH_DATE', 400, 'Telegram payload missing auth_date');
  }

  const maxAgeSeconds = opts?.maxAgeSeconds ?? 60 * 60 * 24;
  const nowSeconds = Math.floor((opts?.now ?? new Date()).getTime() / 1000);
  if (authDateSeconds > nowSeconds + 60) {
    throw new AuthError('TELEGRAM_AUTH_DATE_INVALID', 400, 'Telegram auth_date is in the future');
  }
  if (nowSeconds - authDateSeconds > maxAgeSeconds) {
    throw new AuthError('TELEGRAM_AUTH_EXPIRED', 401, 'Telegram login payload expired');
  }

  const pairs: string[] = [];
  for (const [k, v] of Object.entries(normalized)) {
    if (k === 'hash') continue;
    pairs.push(`${k}=${v}`);
  }
  pairs.sort((a, b) => a.localeCompare(b));
  const dataCheckString = pairs.join('\n');

  const secretKey = crypto.createHash('sha256').update(botToken).digest();
  const computed = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

  if (!timingSafeEqualHex(computed, hash)) {
    throw new AuthError('TELEGRAM_HASH_MISMATCH', 401, 'Invalid Telegram login signature');
  }

  return { ok: true, normalized };
}
