import { Repository } from 'typeorm';
import { AppDataSource } from '../database/config';
import { AuditLog, AuditAction, AuditResource } from '../entities/auditLog';

export class AuditLogService {
  private auditLogRepository: Repository<AuditLog>;

  constructor() {
    this.auditLogRepository = AppDataSource.getRepository(AuditLog);
  }

  /**
   * Log an audit event
   */
  async logEvent(
    userId: string | null,
    action: AuditAction,
    resource: AuditResource,
    resourceId?: string,
    description?: string,
    oldValues?: Record<string, any>,
    newValues?: Record<string, any>,
    metadata?: Record<string, any>,
    ipAddress?: string,
    userAgent?: string,
    success: boolean = true,
    errorMessage?: string,
  ): Promise<AuditLog> {
    const auditLog = this.auditLogRepository.create({
      userId,
      action,
      resource,
      resourceId,
      description,
      oldValues,
      newValues,
      metadata,
      ipAddress,
      userAgent,
      success,
      errorMessage: errorMessage?.trim() || undefined,
    });

    return await this.auditLogRepository.save(auditLog);
  }

  /**
   * Log user login event
   */
  async logLogin(
    userId: string,
    ipAddress?: string,
    userAgent?: string,
    metadata?: Record<string, any>,
  ): Promise<AuditLog> {
    return await this.logEvent(
      userId,
      AuditAction.LOGIN,
      AuditResource.USER,
      userId,
      'User logged in',
      undefined,
      undefined,
      metadata,
      ipAddress,
      userAgent,
      true,
    );
  }

  /**
   * Log user logout event
   */
  async logLogout(
    userId: string,
    sessionId?: string,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<AuditLog> {
    return await this.logEvent(
      userId,
      AuditAction.LOGOUT,
      AuditResource.SESSION,
      sessionId,
      'User logged out',
      undefined,
      undefined,
      undefined,
      ipAddress,
      userAgent,
      true,
    );
  }

  /**
   * Log user registration event
   */
  async logRegistration(
    userId: string,
    userData: Record<string, any>,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<AuditLog> {
    return await this.logEvent(
      userId,
      AuditAction.REGISTER,
      AuditResource.USER,
      userId,
      'User registered',
      undefined,
      userData,
      undefined,
      ipAddress,
      userAgent,
      true,
    );
  }

  /**
   * Log profile update event
   */
  async logProfileUpdate(
    userId: string,
    oldValues: Record<string, any>,
    newValues: Record<string, any>,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<AuditLog> {
    return await this.logEvent(
      userId,
      AuditAction.PROFILE_UPDATE,
      AuditResource.PROFILE,
      userId,
      'User profile updated',
      oldValues,
      newValues,
      undefined,
      ipAddress,
      userAgent,
      true,
    );
  }

  /**
   * Log token refresh event
   */
  async logTokenRefresh(
    userId: string,
    sessionId?: string,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<AuditLog> {
    return await this.logEvent(
      userId,
      AuditAction.TOKEN_REFRESH,
      AuditResource.TOKEN,
      sessionId,
      'Token refreshed',
      undefined,
      undefined,
      undefined,
      ipAddress,
      userAgent,
      true,
    );
  }

  /**
   * Log failed authentication attempt
   */
  async logFailedLogin(
    username: string,
    ipAddress?: string,
    userAgent?: string,
    errorMessage?: string,
  ): Promise<AuditLog | null> {
    // For failed logins, we might not have a userId yet
    // This is a simplified approach - in production you might want to handle this differently
    try {
      // Try to find user by username to get userId
      const userService = (await import('./userService')).UserService;
      const userServiceInstance = new userService();
      const user = await userServiceInstance.findByUsername(username);

      if (user) {
        return await this.logEvent(
          user.id,
          AuditAction.LOGIN,
          AuditResource.USER,
          user.id,
          'Failed login attempt',
          undefined,
          undefined,
          { username },
          ipAddress,
          userAgent,
          false,
          errorMessage,
        );
      }
    } catch (error) {
      // If we can't find the user, we'll skip logging for now
      // In production, you might want to log anonymous failed attempts
    }

    return null;
  }

  /**
   * Get audit logs for a user
   */
  async getUserAuditLogs(
    userId: string,
    limit: number = 50,
    offset: number = 0,
  ): Promise<AuditLog[]> {
    return await this.auditLogRepository.find({
      where: { userId },
      relations: { user: true },
      order: { createdAt: 'DESC' },
      take: limit,
      skip: offset,
    });
  }

  /**
   * Get audit logs by action
   */
  async getAuditLogsByAction(
    action: AuditAction,
    limit: number = 50,
    offset: number = 0,
  ): Promise<AuditLog[]> {
    return await this.auditLogRepository.find({
      where: { action },
      relations: { user: true },
      order: { createdAt: 'DESC' },
      take: limit,
      skip: offset,
    });
  }

  /**
   * Get audit logs by resource
   */
  async getAuditLogsByResource(
    resource: AuditResource,
    resourceId?: string,
    limit: number = 50,
    offset: number = 0,
  ): Promise<AuditLog[]> {
    const where: any = { resource };
    if (resourceId) {
      where.resourceId = resourceId;
    }

    return await this.auditLogRepository.find({
      where,
      relations: { user: true },
      order: { createdAt: 'DESC' },
      take: limit,
      skip: offset,
    });
  }

  /**
   * Get audit statistics
   */
  async getAuditStats(): Promise<{
    total: number;
    successful: number;
    failed: number;
    byAction: Record<string, number>;
  }> {
    const [total, successful, failed] = await Promise.all([
      this.auditLogRepository.count(),
      this.auditLogRepository.count({ where: { success: true } }),
      this.auditLogRepository.count({ where: { success: false } }),
    ]);

    // Get action breakdown
    const actionStats = await this.auditLogRepository
      .createQueryBuilder('audit_log')
      .select('action')
      .addSelect('COUNT(*)', 'count')
      .groupBy('action')
      .getRawMany();

    const byAction: Record<string, number> = {};
    actionStats.forEach((stat: any) => {
      byAction[stat.action] = parseInt(stat.count);
    });

    return { total, successful, failed, byAction };
  }

  /**
   * Clean up old audit logs (keep last N days)
   */
  async cleanupOldLogs(daysToKeep: number = 90): Promise<number> {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - daysToKeep);

    const result = await this.auditLogRepository
      .createQueryBuilder()
      .delete()
      .from(AuditLog)
      .where('createdAt < :cutoffDate', { cutoffDate })
      .execute();

    return result.affected || 0;
  }
}
