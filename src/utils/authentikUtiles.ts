import crypto from 'crypto';
import { Repository } from 'typeorm';
import { AuthentikClient, AppDataSource, getRedisClient } from '../config';
import { User } from '../entities';

export interface ProvisionResult {
  authentikSub: string;
}

export class AuthentikServiceUtiles {
  private userRepo: Repository<User>;
  private client?: AuthentikClient;

  constructor() {
    this.userRepo = AppDataSource.getRepository(User);
  }

  async provisionUser(phone: string, userId: string): Promise<ProvisionResult> {
    try {
      const strippedPhone = phone.replace(/^\+/, '');
      const result = await this.getClient().loginUserByPhone(
        strippedPhone,
        `${strippedPhone}@phone.autofik.dev`,
        crypto.randomUUID(),
      );

      if (!result.success) {
        console.warn(
          `[AuthentikService] provisionUser failed for userId=${userId}: ${result.error}`,
        );
        return { authentikSub: '' };
      }

      const pk = String(result.user.pk);
      await this.userRepo.update(userId, { authentikUserId: pk });

      return { authentikSub: pk };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`[AuthentikService] provisionUser threw for userId=${userId}: ${message}`);
      return { authentikSub: '' };
    }
  }

  async getTokensForUser(
    authentikPk: string,
    phone: string,
  ): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
    return this.withUserLock(authentikPk, async () => {
      const username = phone.replace(/^\+/, '');
      const freshPassword = crypto.randomBytes(24).toString('base64url');
      await this.getClient().setUserPassword(authentikPk, freshPassword);
      const state = Buffer.from(
        JSON.stringify({ deviceId: phone, nonce: crypto.randomUUID() }),
      ).toString('base64url');
      const { code, codeVerifier } = await this.getClient().getAuthCodeViaRecovery(authentikPk, state, username, freshPassword);
      return await this.getClient().exchangeAuthCode(code, codeVerifier);
    });
  }

  // Prevents concurrent logins for the same user from overwriting each other's
  // temporary password mid-flow. Falls through silently if Redis is unavailable.
  private async withUserLock<T>(authentikPk: string, fn: () => Promise<T>): Promise<T> {
    const key = `lock:authentik:${authentikPk}`;
    const token = crypto.randomUUID();
    let acquired = false;
    try {
      acquired = (await getRedisClient().set(key, token, 'PX', 30000, 'NX')) === 'OK';
    } catch {
      // Redis unavailable — proceed without lock
    }
    try {
      return await fn();
    } finally {
      if (acquired) {
        try {
          const current = await getRedisClient().get(key);
          if (current === token) await getRedisClient().del(key);
        } catch { /* ignore */ }
      }
    }
  }

  async setProfileVerified(authentikPk: string): Promise<void> {
    await this.getClient().setUserAttributes(authentikPk, { profile_verified: true });
  }

  async assignRoleGroup(authentikPk: string, groupName: string): Promise<void> {
    await this.getClient().addUserToGroup(authentikPk, groupName);
  }

  buildAuthUrl(deviceId: string): string {
    const state = Buffer.from(JSON.stringify({ deviceId, nonce: crypto.randomUUID() })).toString(
      'base64url',
    );
    return this.getClient().buildAuthUrl(state);
  }

  async exchangeCode(
    code: string,
    codeVerifier?: string,
  ): Promise<{
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    preferredUsername: string;
    authentikPk: string;
  }> {
    const tokens = await this.getClient().exchangeAuthCode(code, codeVerifier);
    const userInfo = await this.getClient().getUserInfo(tokens.accessToken);
    if (!userInfo.success) {
      throw new Error('Failed to get user info from Authentik after code exchange');
    }
    const preferredUsername: string = userInfo.user.preferred_username || '';
    const found = await this.getClient().findUserByUsername(preferredUsername);
    if (!found.success || !found.user) {
      throw new Error(`Authentik user not found for username: ${preferredUsername}`);
    }
    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresIn: tokens.expiresIn,
      preferredUsername,
      authentikPk: String(found.user.pk),
    };
  }

  async refreshOAuthToken(
    refreshToken: string,
  ): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
    return await this.getClient().refreshOAuthToken(refreshToken);
  }

  async revokeAccessToken(accessToken: string): Promise<void> {
    const result = await this.getClient().revokeToken(accessToken, 'access_token');
    if (!result.success) {
      console.warn('[AuthentikService] revokeAccessToken failed:', result.error);
    }
  }

  async revokeRefreshToken(refreshToken: string): Promise<void> {
    const result = await this.getClient().revokeToken(refreshToken, 'refresh_token');
    if (!result.success) {
      console.warn('[AuthentikService] revokeRefreshToken failed:', result.error);
    }
  }

  private getClient(): AuthentikClient {
    if (!this.client) {
      const env = (name: string) => {
        const v = process.env[name];
        if (!v) throw new Error(`Missing required environment variable: ${name}`);
        return v;
      };
      this.client = new AuthentikClient({
        baseUrl: env('AUTHENTIK_URL'),
        clientId: env('AUTHENTIK_CLIENT_ID'),
        clientSecret: env('AUTHENTIK_CLIENT_SECRET'),
        redirectUri: env('AUTHENTIK_REDIRECT_URI'),
        apiToken: env('AUTHENTIK_API_TOKEN'),
      });
    }
    return this.client;
  }
}
