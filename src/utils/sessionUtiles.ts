import { Repository } from 'typeorm';
import { AppDataSource } from '../config';
import { User, VerifyToken } from '../entities';
import { TokenStatus } from '../enum';

export interface AccessTokenPayload {
  sub: string;
  deviceId: string;
  role: string;
  sessionId: string;
}

export interface IssuedTokens {
  accessToken: string;
  accessTokenExpiresAt: Date;
  sessionId: string;
  refreshToken: string;
  idToken?: string;
}

export class SessionServiceUtiles {
  private repo: Repository<VerifyToken>;

  constructor() {
    this.repo = AppDataSource.getRepository(VerifyToken);
  }

  async issueTokens(
    user: User,
    deviceId: string,
    appPasswordIdentifier: string,
    authentikToken: string,
    opts?: { profileVerify?: boolean; expiresIn?: number; refreshToken?: string; idToken?: string },
  ): Promise<IssuedTokens> {
    let record = await this.repo.findOne({ where: { userId: user.id, deviceId } });
    if (!record) {
      record = this.repo.create({ userId: user.id, deviceId });
    }

    record.refreshToken = opts?.refreshToken || appPasswordIdentifier;
    record.otpVerify = true;
    record.profileVerify = opts?.profileVerify ?? record.profileVerify ?? false;
    record.status = TokenStatus.SUCCESS;

    const saved = await this.repo.save(record);

    const expiresInSeconds = opts?.expiresIn ?? 30 * 60;
    const accessTokenExpiresAt = new Date(Date.now() + expiresInSeconds * 1000);

    return { accessToken: authentikToken, accessTokenExpiresAt, sessionId: saved.id, refreshToken: opts?.refreshToken || appPasswordIdentifier, idToken: opts?.idToken };
  }

  async findById(sessionId: string): Promise<VerifyToken | null> {
    return await this.repo.findOne({
      where: { id: sessionId, status: TokenStatus.SUCCESS },
      relations: { user: true },
    });
  }

  async setProfileVerified(sessionId: string): Promise<void> {
    await this.repo.update(sessionId, { profileVerify: true });
  }

  async updateProfileVerify(sessionId: string, profileVerify: boolean): Promise<void> {
    await this.repo.update(sessionId, { profileVerify });
  }

  async revoke(sessionId: string): Promise<void> {
    await this.repo.update(sessionId, { status: TokenStatus.UNAUTH });
  }
}
