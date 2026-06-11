import { Repository } from 'typeorm';
import { AppDataSource } from '../database/config';
import { LoginType, User, UserRole, UserStatus } from '../entities/user';
import { UserProfile } from '../entities/userProfile';

export type UserProfileUpdate = Partial<
  Pick<UserProfile, 'username' | 'profileImage' | 'gender' | 'dob'>
>;

export class UserService {
  private userRepository: Repository<User>;
  private profileRepository: Repository<UserProfile>;

  constructor() {
    this.userRepository = AppDataSource.getRepository(User);
    this.profileRepository = AppDataSource.getRepository(UserProfile);
  }

  async findByPhone(phoneNumber: string): Promise<User | null> {
    return await this.userRepository.findOne({
      where: { phoneNumber },
      relations: { profile: true },
    });
  }

  async findById(id: string): Promise<User | null> {
    return await this.userRepository.findOne({
      where: { id },
      relations: { profile: true },
    });
  }

  async createWithPhone(phoneNumber: string, loginType: LoginType): Promise<User> {
    const user = this.userRepository.create({
      phoneNumber,
      loginType,
      role: UserRole.USER,
      userStatus: UserStatus.ACTIVE,
    });

    return await this.userRepository.save(user);
  }

  async updateLastLogin(id: string): Promise<void> {
    await this.userRepository.update(id, { lastLogin: new Date() });
  }

  async updateProfile(userId: string, updates: UserProfileUpdate): Promise<UserProfile> {
    const existing = await this.profileRepository.findOne({ where: { userId } });

    if (existing) {
      Object.assign(existing, updates);
      return await this.profileRepository.save(existing);
    }

    const created = this.profileRepository.create({ userId, ...updates });
    return await this.profileRepository.save(created);
  }
}
