import crypto from 'crypto';
import { Repository } from 'typeorm';
import { AuthentikClient } from '../config/authentikConfigs';
import { AppDataSource } from '../database/config';
import { User } from '../entities/user';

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
