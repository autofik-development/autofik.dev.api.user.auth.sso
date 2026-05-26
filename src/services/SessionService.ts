import { Repository } from 'typeorm';
import { AppDataSource } from '../database/config';
import { Session, SessionStatus } from '../entities/session';
import { UserProfile } from '../entities/userProfile';
import crypto from 'crypto';

export class SessionService {
  private sessionRepository: Repository<Session>;

  constructor() {
    this.sessionRepository = AppDataSource.getRepository(Session);
  }

  /**
   * Create a new session for a user
   */
  async createSession(
    userId: string,
    accessToken: string,
    refreshToken: string,
    accessTokenExpiresAt: Date,
    refreshTokenExpiresAt: Date,
    ipAddress?: string,
    userAgent?: string,
    metadata?: Record<string, any>,
  ): Promise<Session> {
    // Hash tokens for secure storage and lookup
    const accessTokenHash = this.hashToken(accessToken);
    const refreshTokenHash = this.hashToken(refreshToken);

    const session = this.sessionRepository.create({
      userId,
      accessTokenHash,
      refreshTokenHash,
      accessToken: this.encryptToken(accessToken), // Encrypt for storage
      refreshToken: this.encryptToken(refreshToken),
      accessTokenExpiresAt,
      refreshTokenExpiresAt,
      status: SessionStatus.ACTIVE,
      ipAddress,
      userAgent,
      metadata,
    });

    return await this.sessionRepository.save(session);
  }

  /**
   * Find session by access token hash
   */
  async findByAccessTokenHash(accessTokenHash: string): Promise<Session | null> {
    return await this.sessionRepository.findOne({
      where: { accessTokenHash, status: SessionStatus.ACTIVE },
      relations: { user: true },
    });
  }

  /**
   * Find session by refresh token hash
   */
  async findByRefreshTokenHash(refreshTokenHash: string): Promise<Session | null> {
    return await this.sessionRepository.findOne({
      where: { refreshTokenHash, status: SessionStatus.ACTIVE },
      relations: { user: true },
    });
  }

  /**
   * Get all active sessions for a user
   */
  async getUserSessions(userId: string): Promise<Session[]> {
    return await this.sessionRepository.find({
      where: { userId, status: SessionStatus.ACTIVE },
      order: { createdAt: 'DESC' },
    });
  }

  /**
   * Revoke a specific session
   */
  async revokeSession(sessionId: string): Promise<void> {
    await this.sessionRepository.update(sessionId, {
      status: SessionStatus.REVOKED,
    });
  }

  /**
   * Revoke all sessions for a user
   */
  async revokeAllUserSessions(userId: string, exceptSessionId?: string): Promise<void> {
    const query = this.sessionRepository
      .createQueryBuilder()
      .update(Session)
      .set({ status: SessionStatus.REVOKED })
      .where('userId = :userId', { userId });

    if (exceptSessionId) {
      query.andWhere('id != :exceptSessionId', { exceptSessionId });
    }

    await query.execute();
  }

  /**
   * Clean up expired sessions
   */
  async cleanupExpiredSessions(): Promise<number> {
    const result = await this.sessionRepository
      .createQueryBuilder()
      .update(Session)
      .set({ status: SessionStatus.EXPIRED })
      .where('status = :activeStatus AND refreshTokenExpiresAt < :now', {
        activeStatus: SessionStatus.ACTIVE,
        now: new Date(),
      })
      .execute();

    return result.affected || 0;
  }

  /**
   * Get session statistics
   */
  async getSessionStats(): Promise<{
    total: number;
    active: number;
    expired: number;
    revoked: number;
  }> {
    const [total, active, expired, revoked] = await Promise.all([
      this.sessionRepository.count(),
      this.sessionRepository.count({ where: { status: SessionStatus.ACTIVE } }),
      this.sessionRepository.count({ where: { status: SessionStatus.EXPIRED } }),
      this.sessionRepository.count({ where: { status: SessionStatus.REVOKED } }),
    ]);

    return { total, active, expired, revoked };
  }

  /**
   * Validate and get session from access token
   */
  async validateAccessToken(accessToken: string): Promise<Session | null> {
    const accessTokenHash = this.hashToken(accessToken);
    const session = await this.findByAccessTokenHash(accessTokenHash);

    if (!session || !session.isActive) {
      return null;
    }

    return session;
  }

  /**
   * Validate and get session from refresh token
   */
  async validateRefreshToken(refreshToken: string): Promise<Session | null> {
    const refreshTokenHash = this.hashToken(refreshToken);
    const session = await this.findByRefreshTokenHash(refreshTokenHash);

    if (!session || !session.isRefreshable) {
      return null;
    }

    return session;
  }

  /**
   * Update session with new tokens
   */
  async updateSessionTokens(
    sessionId: string,
    accessToken: string,
    refreshToken: string,
    accessTokenExpiresAt: Date,
    refreshTokenExpiresAt: Date,
  ): Promise<void> {
    const accessTokenHash = this.hashToken(accessToken);
    const refreshTokenHash = this.hashToken(refreshToken);

    await this.sessionRepository.update(sessionId, {
      accessTokenHash,
      refreshTokenHash,
      accessToken: this.encryptToken(accessToken),
      refreshToken: this.encryptToken(refreshToken),
      accessTokenExpiresAt,
      refreshTokenExpiresAt,
    });
  }

  /**
   * Hash token for secure storage
   */
  private hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  /**
   * Encrypt token for storage (basic encryption - use proper encryption in production)
   */
  private encryptToken(token: string): string {
    // In production, use proper encryption with a secret key
    // This is a basic example - implement proper encryption
    const secret = process.env.ENCRYPTION_SECRET || 'default-secret-key';
    return Buffer.from(token).toString('base64');
  }

  /**
   * Decrypt token (basic decryption - use proper decryption in production)
   */
  decryptToken(encryptedToken: string): string {
    // In production, use proper decryption
    return Buffer.from(encryptedToken, 'base64').toString();
  }
}
