import crypto from 'crypto';
import { Repository } from 'typeorm';
import { AuthentikClient, AppDataSource } from '../config';
import { User } from '../entities';

export interface ProvisionResult {
  authentikSub: string;
  appPasswordIdentifier: string;
  appPasswordKey: string;
}

export class AuthentikServiceUtiles {
  private userRepo: Repository<User>;
  private client?: AuthentikClient;

  constructor() {
    this.userRepo = AppDataSource.getRepository(User);
  }

  async provisionUser(phone: string, userId: string, deviceId: string): Promise<ProvisionResult> {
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
        return { authentikSub: '', appPasswordIdentifier: '', appPasswordKey: '' };
      }

      const pk = String(result.user.pk);
      await this.userRepo.update(userId, { authentikUserId: pk });

      const appPassword = await this.getClient().createAppPassword(pk, deviceId);
      if (!appPassword.success || !appPassword.identifier || !appPassword.key) {
        console.warn(
          `[AuthentikService] createAppPassword failed for userId=${userId}: ${appPassword.success ? 'missing fields' : appPassword.error}`,
        );
        return { authentikSub: pk, appPasswordIdentifier: '', appPasswordKey: '' };
      }

      return {
        authentikSub: pk,
        appPasswordIdentifier: appPassword.identifier,
        appPasswordKey: appPassword.key,
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`[AuthentikService] provisionUser threw for userId=${userId}: ${message}`);
      return { authentikSub: '', appPasswordIdentifier: '', appPasswordKey: '' };
    }
  }

  async getOrCreateAppPassword(
    authentikPk: string,
    deviceId: string,
  ): Promise<{ identifier: string; key: string }> {
    const identifier = `tg-${authentikPk}-${deviceId}`;
    const existing = await this.getClient().getAppPasswordKey(identifier);
    if (existing.success && existing.key) {
      return { identifier, key: existing.key };
    }
    const created = await this.getClient().createAppPassword(authentikPk, deviceId);
    if (!created.success || !created.key || !created.identifier) {
      throw new Error('Failed to create app password');
    }
    return { identifier: created.identifier, key: created.key };
  }

  async mintToken(phone: string, appPasswordKey: string) {
    const username = phone.replace(/^\+/, '');
    return await this.getClient().mintToken(username, appPasswordKey);
  }

  async setProfileVerified(authentikPk: string): Promise<void> {
    await this.getClient().setUserAttributes(authentikPk, { profile_verified: true });
  }

  async assignRoleGroup(authentikPk: string, groupName: string): Promise<void> {
    await this.getClient().addUserToGroup(authentikPk, groupName);
  }

  async deleteAppPassword(identifier: string): Promise<void> {
    await this.getClient().deleteAppPassword(identifier);
  }

  async revokeToken(token: string): Promise<void> {
    await this.getClient().revokeToken(token);
  }

  async refreshAccessToken(
    refreshToken: string,
  ): Promise<{ accessToken: string; expiresIn: number }> {
    const result = await this.getClient().refreshToken(refreshToken);
    if (!result.success || !result.accessToken) {
      throw new Error(result.error || 'Failed to refresh access token');
    }
    return {
      accessToken: result.accessToken,
      expiresIn: result.expiresIn,
    };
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
