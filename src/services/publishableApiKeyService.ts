import crypto from 'crypto';

export class PublishableApiKeyService {
  private static cachedKey: string | undefined;

  static generate(): string {
    const raw = crypto.randomBytes(32).toString('hex');
    const formatted = `pk_${raw.slice(0, 8)}_${raw.slice(8, 20)}_${raw.slice(20)}`;
    return formatted;
  }

  static resolveConfiguredKey(): string | undefined {
    if (this.cachedKey) return this.cachedKey;
    const envKey = process.env.PUBLISHABLE_API_KEY;
    if (envKey) {
      this.cachedKey = envKey;
    }
    return envKey;
  }

  static configure(key: string): void {
    this.cachedKey = key;
  }

  static validate(key: string): boolean {
    const configured = this.resolveConfiguredKey();
    if (!configured) return false;
    return crypto.timingSafeEqual(Buffer.from(key), Buffer.from(configured));
  }
}
