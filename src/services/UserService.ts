import { Repository } from 'typeorm';
import { AppDataSource } from '../database/config';
import { UserProfile, UserStatus, UserRole } from '../entities/userProfile';

export class UserService {
  private userRepository: Repository<UserProfile>;

  constructor() {
    this.userRepository = AppDataSource.getRepository(UserProfile);
  }

  /**
   * Create a new user profile linked to Authentik
   */
  async createUserProfile(params: {
    authentikId: string;
    username: string;
    email: string;
    firstName?: string;
    lastName?: string;
    phone?: string;
    avatar?: string;
    emailVerified?: boolean;
    metadata?: Record<string, any>;
  }): Promise<UserProfile> {
    const userProfile = this.userRepository.create({
      authentikId: params.authentikId,
      username: params.username,
      email: params.email,
      firstName: params.firstName,
      lastName: params.lastName,
      phone: params.phone,
      avatar: params.avatar,
      status: UserStatus.ACTIVE,
      role: UserRole.USER,
      emailVerified: params.emailVerified ?? false,
      metadata: params.metadata,
    });

    return await this.userRepository.save(userProfile);
  }

  /**
   * Find user by Authentik ID
   */
  async findByAuthentikId(authentikId: string): Promise<UserProfile | null> {
    return await this.userRepository.findOne({
      where: { authentikId },
      relations: { sessions: true, auditLogs: true },
    });
  }

  /**
   * Find user by username
   */
  async findByUsername(username: string): Promise<UserProfile | null> {
    return await this.userRepository.findOne({
      where: { username },
      relations: { sessions: true, auditLogs: true },
    });
  }

  /**
   * Find user by email
   */
  async findByEmail(email: string): Promise<UserProfile | null> {
    return await this.userRepository.findOne({
      where: { email },
      relations: { sessions: true, auditLogs: true },
    });
  }

  /**
   * Find user by phone
   */
  async findByPhone(phone: string): Promise<UserProfile | null> {
    return await this.userRepository.findOne({
      where: { phone },
      relations: { sessions: true, auditLogs: true },
    });
  }

  /**
   * Find user by ID
   */
  async findById(id: string): Promise<UserProfile | null> {
    return await this.userRepository.findOne({
      where: { id },
      relations: { sessions: true, auditLogs: true },
    });
  }

  /**
   * Update user profile
   */
  async updateUserProfile(id: string, updates: Partial<UserProfile>): Promise<UserProfile | null> {
    await this.userRepository.update(id, updates);
    return await this.findById(id);
  }

  /**
   * Update last login timestamp
   */
  async updateLastLogin(id: string): Promise<void> {
    await this.userRepository.update(id, {
      lastLoginAt: new Date(),
    });
  }

  /**
   * Get all active users
   */
  async getActiveUsers(limit?: number, offset?: number): Promise<UserProfile[]> {
    return await this.userRepository.find({
      where: { status: UserStatus.ACTIVE },
      relations: { sessions: true },
      take: limit,
      skip: offset,
      order: { createdAt: 'DESC' },
    });
  }

  /**
   * Get user statistics
   */
  async getUserStats(): Promise<{
    total: number;
    active: number;
    inactive: number;
    suspended: number;
  }> {
    const [total, active, inactive, suspended] = await Promise.all([
      this.userRepository.count(),
      this.userRepository.count({ where: { status: UserStatus.ACTIVE } }),
      this.userRepository.count({ where: { status: UserStatus.INACTIVE } }),
      this.userRepository.count({ where: { status: UserStatus.SUSPENDED } }),
    ]);

    return { total, active, inactive, suspended };
  }

  /**
   * Soft delete user (mark as inactive)
   */
  async deactivateUser(id: string): Promise<void> {
    await this.userRepository.update(id, { status: UserStatus.INACTIVE });
  }

  /**
   * Reactivate user
   */
  async reactivateUser(id: string): Promise<void> {
    await this.userRepository.update(id, { status: UserStatus.ACTIVE });
  }

  /**
   * Permanently delete user
   */
  async deleteUser(id: string): Promise<void> {
    await this.userRepository.delete(id);
  }
}
