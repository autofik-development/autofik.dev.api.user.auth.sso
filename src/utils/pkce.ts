import crypto from 'crypto';

export interface PkceState {
  codeVerifier: string;
  redirectUri: string;
  createdAt: number;
}

export function generateCodeVerifier(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function generateCodeChallenge(verifier: string): string {
  return crypto.createHash('sha256').update(verifier).digest('base64url');
}

export function encodeState(obj: Record<string, string>): string {
  return Buffer.from(JSON.stringify(obj)).toString('base64url');
}

export function decodeState(encoded: string): Record<string, string> {
  return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
}
