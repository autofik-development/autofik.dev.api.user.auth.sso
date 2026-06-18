import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { Repository } from 'typeorm';
import { AppDataSource } from '../database/config';
import { User } from '../entities/user';
import { VerifyToken } from '../entities';
import { TokenStatus } from '../enum';

const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret';
const ACCESS_TOKEN_EXP = process.env.ACCESS_TOKEN_EXP || '15m';
const REFRESH_TOKEN_EXP = process.env.REFRESH_TOKEN_EXP || '7d';

export interface AccessTokenPayload {
  sub: string;
  deviceId: string;
  role: string;
  sessionId: string;
}

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: Date;
  refreshTokenExpiresAt: Date;
  sessionId: string;
}

export class SessionServiceUtiles {
  private repo: Repository<VerifyToken>;

  constructor() {
    this.repo = AppDataSource.getRepository(VerifyToken);
  }

  /**
   * Issue a new access/refresh token pair for a user+device, persisting the
   * hashed refresh token on the device's verify_token record.
   */
  async issueTokens(
    user: User,
    deviceId: string,
    opts?: { profileVerify?: boolean },
  ): Promise<IssuedTokens> {
    let record = await this.repo.findOne({ where: { userId: user.id, deviceId } });
    if (!record) {
      record = this.repo.create({ userId: user.id, deviceId });
    }

    const refreshToken = crypto.randomBytes(40).toString('hex');
    record.refreshToken = this.hashToken(refreshToken);
    record.otpVerify = true;
    record.profileVerify = opts?.profileVerify ?? record.profileVerify ?? false;
    record.status = TokenStatus.SUCCESS;

    const saved = await this.repo.save(record);

    const payload: AccessTokenPayload = {
      sub: user.id,
      deviceId,
      role: user.role,
      sessionId: saved.id,
    };
    const accessToken = jwt.sign(payload, JWT_SECRET, { expiresIn: ACCESS_TOKEN_EXP } as any);

    return {
      accessToken,
      refreshToken,
      accessTokenExpiresAt: this.computeExpiry(ACCESS_TOKEN_EXP),
      refreshTokenExpiresAt: this.computeExpiry(REFRESH_TOKEN_EXP),
      sessionId: saved.id,
    };
  }

  verifyAccessToken(token: string): AccessTokenPayload {
    return jwt.verify(token, JWT_SECRET) as AccessTokenPayload;
  }

  async findByRefreshToken(refreshToken: string): Promise<VerifyToken | null> {
    return await this.repo.findOne({
      where: { refreshToken: this.hashToken(refreshToken), status: TokenStatus.SUCCESS },
      relations: { user: true },
    });
  }

  async setProfileVerified(sessionId: string): Promise<void> {
    await this.repo.update(sessionId, { profileVerify: true });
  }

  async revoke(sessionId: string): Promise<void> {
    await this.repo.update(sessionId, { status: TokenStatus.UNAUTH });
  }

  private hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  private computeExpiry(exp: string): Date {
    return new Date(Date.now() + this.expToSeconds(exp) * 1000);
  }

  /** Very small parser for values like '15m', '7d', '3600'. */
  private expToSeconds(exp: string): number {
    if (/^\d+$/.test(exp)) return parseInt(exp, 10);
    const m = exp.match(/^(\d+)([smhd])$/);
    if (!m) return 0;
    const v = parseInt(m[1], 10);
    switch (m[2]) {
      case 's':
        return v;
      case 'm':
        return v * 60;
      case 'h':
        return v * 3600;
      case 'd':
        return v * 86400;
      default:
        return v;
    }
  }
}
