import { Repository } from 'typeorm';
import { AppDataSource } from '../database/config';
import { User } from '../entities/user';
import { VerifyToken } from '../entities';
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
}

export class SessionServiceUtiles {
  private repo: Repository<VerifyToken>;

  constructor() {
    this.repo = AppDataSource.getRepository(VerifyToken);
  }

  async issueTokens(
    user: User,
    deviceId: string,
    authentikAccessToken: string,
    appPasswordIdentifier: string,
    opts?: { profileVerify?: boolean },
  ): Promise<IssuedTokens> {
    let record = await this.repo.findOne({ where: { userId: user.id, deviceId } });
    if (!record) {
      record = this.repo.create({ userId: user.id, deviceId });
    }

    record.refreshToken = appPasswordIdentifier;
    record.otpVerify = true;
    record.profileVerify = opts?.profileVerify ?? record.profileVerify ?? false;
    record.status = TokenStatus.SUCCESS;

    const saved = await this.repo.save(record);

    return {
      accessToken: authentikAccessToken,
      accessTokenExpiresAt: new Date(Date.now() + 30 * 60 * 1000),
      sessionId: saved.id,
    };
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

  async revoke(sessionId: string): Promise<void> {
    await this.repo.update(sessionId, { status: TokenStatus.UNAUTH });
  }
}
