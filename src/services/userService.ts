import crypto from 'crypto';
import { Repository } from 'typeorm';
import { AppDataSource, getMinioClient } from '../config';
import { User, UserProfile, Vehicle, VerifyProfile } from '../entities';
import { LoginType, UserRole, UserStatus } from '../enum';

export type UserProfileUpdate = Partial<
  Pick<UserProfile, 'username' | 'profileImage' | 'gender' | 'dob'>
>;

export class UserService {
  private userRepository: Repository<User>;
  private profileRepository: Repository<UserProfile>;
  private vehicleRepository: Repository<Vehicle>;
  private verifyProfileRepository: Repository<VerifyProfile>;

  constructor() {
    this.userRepository = AppDataSource.getRepository(User);
    this.profileRepository = AppDataSource.getRepository(UserProfile);
    this.vehicleRepository = AppDataSource.getRepository(Vehicle);
    this.verifyProfileRepository = AppDataSource.getRepository(VerifyProfile);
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

  async findByAuthentikSub(authentikSub: string): Promise<User | null> {
    return await this.userRepository.findOne({ where: { authentikSub } });
  }

  async createWithPhone(phoneNumber: string, loginType: LoginType): Promise<User> {
    const user = this.userRepository.create({
      phoneNumber,
      loginType,
      role: UserRole.USER,
      userStatus: UserStatus.PENDING,
      referralCode: this.generateReferralCode(),
    });

    return await this.userRepository.save(user);
  }

  private generateReferralCode(): string {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    const part1 = Array.from(crypto.randomBytes(3))
      .map((b) => chars[b % chars.length])
      .join('');
    const part2 = String(crypto.randomInt(0, 10000)).padStart(4, '0');
    return `USC-${part1}-${part2}`;
  }

  async updateLoginType(id: string, loginType: LoginType): Promise<void> {
    await this.userRepository.update(id, { loginType });
  }

  async updateAuthentikId(id: string, authentikUserId: string): Promise<void> {
    await this.userRepository.update(id, { authentikUserId });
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

  async countVehicles(userId: string): Promise<number> {
    return await this.vehicleRepository.count({ where: { userId } });
  }

  async getProfile(userId: string): Promise<UserProfile | null> {
    return await this.profileRepository.findOne({ where: { userId } });
  }

  async isProfileAndVehicleVerified(userId: string): Promise<boolean> {
    const [profile, vehicleCount] = await Promise.all([
      this.profileRepository.findOne({ where: { userId } }),
      this.countVehicles(userId),
    ]);
    const profileVerified = Boolean(profile?.username && profile.profileImage);
    const vehicleVerified = vehicleCount > 0;
    return profileVerified && vehicleVerified;
  }

  async ensureVerificationRecord(userId: string): Promise<boolean> {
    const eligible = await this.isProfileAndVehicleVerified(userId);
    const profile = await this.profileRepository.findOne({ where: { userId } });
    const existing = await this.verifyProfileRepository.findOne({ where: { userId } });

    if (!eligible) {
      return false;
    }

    if (!profile?.username || !profile.profileImage || !profile.id) {
      return false;
    }

    if (existing) {
      if (!existing.verified) {
        await this.verifyProfileRepository.update(existing.id, { verified: true });
      }
      await this.userRepository.update(userId, { userStatus: UserStatus.ACTIVE });
      return true;
    }

    const record = this.verifyProfileRepository.create({
      userId,
      userProfileId: profile.id,
      verified: true,
    });
    await this.verifyProfileRepository.save(record);
    await this.userRepository.update(userId, { userStatus: UserStatus.ACTIVE });
    return true;
  }

  async uploadProfileImage(
    userId: string,
    fileBuffer: Buffer,
    contentType: string,
    originalName: string,
  ): Promise<string> {
    const minioClient = getMinioClient();
    const existingProfile = await this.profileRepository.findOne({ where: { userId } });

    if (existingProfile?.profileImage) {
      const parsed = minioClient.parseObjectKey(existingProfile.profileImage);
      if (parsed) {
        try {
          await minioClient.deleteProfileImage(parsed.key);
        } catch {
          console.error(
            `[UserService] Failed to delete old profile image for user ${userId}:`,
            parsed.key,
          );
        }
      }
    }

    const uploadResult = await minioClient.uploadProfileImage(
      userId,
      fileBuffer,
      contentType,
      originalName,
    );
    return uploadResult.url;
  }

  async deleteProfileImage(userId: string): Promise<void> {
    const minioClient = getMinioClient();
    const existingProfile = await this.profileRepository.findOne({ where: { userId } });

    if (existingProfile?.profileImage) {
      const parsed = minioClient.parseObjectKey(existingProfile.profileImage);
      if (parsed) {
        try {
          await minioClient.deleteProfileImage(parsed.key);
        } catch {
          console.error(
            `[UserService] Failed to delete profile image for user ${userId}:`,
            parsed.key,
          );
        }
      }

      existingProfile.profileImage = undefined as unknown as string;
      await this.profileRepository.save(existingProfile);
    }
  }
}
