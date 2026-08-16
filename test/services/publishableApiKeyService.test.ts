import { beforeEach, describe, expect, it } from 'vitest';
import { PublishableApiKeyService } from '../../src/services/publishableApiKeyService';

// PublishableApiKeyService holds its cache in a private static field. Reset it
// directly between tests so behaviour doesn't depend on execution order.
const resetCachedKey = () => {
  (PublishableApiKeyService as unknown as { cachedKey: string | undefined }).cachedKey = undefined;
};

describe('PublishableApiKeyService', () => {
  beforeEach(() => {
    resetCachedKey();
    delete process.env.PUBLISHABLE_API_KEY;
  });

  describe('resolveConfiguredKey', () => {
    it('returns undefined when nothing is cached and no env var is set', () => {
      expect(PublishableApiKeyService.resolveConfiguredKey()).toBeUndefined();
    });

    it('reads and caches the env var when no key is cached yet', () => {
      process.env.PUBLISHABLE_API_KEY = 'env-key-value';

      const result = PublishableApiKeyService.resolveConfiguredKey();

      expect(result).toBe('env-key-value');
    });

    it('returns the cached key on subsequent calls even after the env var is removed', () => {
      process.env.PUBLISHABLE_API_KEY = 'env-key-value';
      expect(PublishableApiKeyService.resolveConfiguredKey()).toBe('env-key-value');

      delete process.env.PUBLISHABLE_API_KEY;

      expect(PublishableApiKeyService.resolveConfiguredKey()).toBe('env-key-value');
    });
  });

  describe('configure', () => {
    it('sets the cached key directly, independent of the env var', () => {
      PublishableApiKeyService.configure('configured-key');

      expect(PublishableApiKeyService.resolveConfiguredKey()).toBe('configured-key');
    });
  });

  describe('validate', () => {
    it('returns false when no key is configured', () => {
      expect(PublishableApiKeyService.validate('anything')).toBe(false);
    });

    it('returns true when the supplied key matches the configured key', () => {
      PublishableApiKeyService.configure('secret-key-123');

      expect(PublishableApiKeyService.validate('secret-key-123')).toBe(true);
    });

    it('returns false for a same-length key that does not match', () => {
      PublishableApiKeyService.configure('secret-key-123');

      expect(PublishableApiKeyService.validate('secret-key-124')).toBe(false);
    });

    it('falls back to the env var to resolve the configured key when nothing is cached', () => {
      process.env.PUBLISHABLE_API_KEY = 'env-configured-key';

      expect(PublishableApiKeyService.validate('env-configured-key')).toBe(true);
    });
  });
});
