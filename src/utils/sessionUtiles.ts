import { MoreThan, Repository } from 'typeorm';
import { AppDataSource } from '../config';
import { User, VerifyToken } from '../entities';
import { TokenStatus } from '../enum';

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export interface AccessTokenPayload {
  sub: string;
  deviceId: string;
  role: string;
  sessionId: string;
}

export interface IssuedTokens {
  accessToken: string;
  accessTokenExpiresAt: string;
  sessionId: string;
}

export class SessionServiceUtiles {
  private repo: Repository<VerifyToken>;

  constructor() {
    this.repo = AppDataSource.getRepository(VerifyToken);
  }

  async issueTokens(
    user: User,
    deviceId: string,
    oauthRefreshToken: string,
    authentikToken: string,
    opts?: { profileVerify?: boolean; expiresIn?: number },
  ): Promise<IssuedTokens> {
    await this.repo.delete({ userId: user.id, deviceId });

    const record = this.repo.create({ userId: user.id, deviceId });
    record.refreshToken = oauthRefreshToken;
    record.otpVerify = true;
    record.profileVerify = opts?.profileVerify ?? false;
    record.status = TokenStatus.SUCCESS;
    record.expiresAt = new Date(Date.now() + SESSION_TTL_MS);

    const saved = await this.repo.save(record);

    const expiresInSeconds = opts?.expiresIn ?? 30 * 60;
    const accessTokenExpiresAt = new Date(Date.now() + expiresInSeconds * 1000)
      .toISOString()
      .replace('T', ' ')
      .replace(/\.\d{3}Z$/, ' UTC');

    return { accessToken: authentikToken, accessTokenExpiresAt, sessionId: saved.id };
  }

  async findById(sessionId: string): Promise<VerifyToken | null> {
    return await this.repo.findOne({
      where: { id: sessionId, status: TokenStatus.SUCCESS, expiresAt: MoreThan(new Date()) },
      relations: { user: true },
    });
  }

  async setProfileVerified(sessionId: string): Promise<void> {
    await this.repo.update(sessionId, { profileVerify: true });
  }

  async updateProfileVerify(sessionId: string, profileVerify: boolean): Promise<void> {
    await this.repo.update(sessionId, { profileVerify });
  }

  async updateRefreshToken(sessionId: string, newRefreshToken: string): Promise<void> {
    await this.repo.update(sessionId, { refreshToken: newRefreshToken });
  }

  async extendExpiry(sessionId: string): Promise<Date> {
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await this.repo.update(sessionId, { expiresAt });
    return expiresAt;
  }

  async revoke(sessionId: string): Promise<void> {
    await this.repo.update(sessionId, { status: TokenStatus.UNAUTH });
  }
}
