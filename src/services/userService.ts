// import { Repository } from 'typeorm';
// import { AppDataSource } from '../database/config';
// import { User, UserStatus, UserRole } from '../entities/user';
// import { UserProfile } from '../entities/userProfile';

// export class UserService {
//   private userRepository: Repository<User>;
//   private profileRepository: Repository<UserProfile>;

//   constructor() {
//     this.userRepository = AppDataSource.getRepository(User);
//     this.profileRepository = AppDataSource.getRepository(UserProfile);
//   }

//   async createUserWithProfile(params: {
//     authentikUserId?: string;
//     username?: string;
//     email?: string;
//     phoneNumber?: string;
//     firstName?: string;
//     lastName?: string;
//     profileImage?: string;
//     role?: UserRole;
//     serviceCode?: string;
//     userStatus?: UserStatus;
//     referralCode?: string;
//   }): Promise<User> {
//     const user = this.userRepository.create({
//       authentikUserId: params.authentikUserId,
//       email: params.email,
//       phoneNumber: params.phoneNumber,
//       role: params.role || UserRole.USER,
//       serviceCode: params.serviceCode || 'USC',
//       userStatus: params.userStatus || UserStatus.ACTIVE,
//       referralCode: params.referralCode,
//     });

//     const savedUser = await this.userRepository.save(user);

//     if (
//       params.username ||
//       params.firstName ||
//       params.lastName ||
//       params.profileImage
//     ) {
//       const profile = this.profileRepository.create({
//         userId: savedUser.id,
//         username: params.username,
//         firstName: params.firstName,
//         lastName: params.lastName,
//         profileImage: params.profileImage,
//       });
//       await this.profileRepository.save(profile);
//     }

//     const hydrated = await this.findById(savedUser.id);
//     return hydrated || savedUser;
//   }

//   async findByAuthentikId(authentikUserId: string): Promise<User | null> {
//     return await this.userRepository.findOne({
//       where: { authentikUserId },
//       relations: { profile: true, sessions: true, authIdentities: true },
//     });
//   }

//   async findByUsername(username: string): Promise<User | null> {
//     return await this.userRepository.findOne({
//       where: { profile: { username } },
//       relations: { profile: true, sessions: true, authIdentities: true },
//     });
//   }

//   async findByEmail(email: string): Promise<User | null> {
//     return await this.userRepository.findOne({
//       where: { email },
//       relations: { profile: true, sessions: true, authIdentities: true },
//     });
//   }

//   async findByPhone(phoneNumber: string): Promise<User | null> {
//     return await this.userRepository.findOne({
//       where: { phoneNumber },
//       relations: { profile: true, sessions: true, authIdentities: true },
//     });
//   }

//   async findById(id: string): Promise<User | null> {
//     return await this.userRepository.findOne({
//       where: { id },
//       relations: { profile: true, sessions: true, authIdentities: true },
//     });
//   }

//   async updateUser(id: string, updates: Partial<User>): Promise<User | null> {
//     await this.userRepository.update(id, updates);
//     return await this.findById(id);
//   }

//   async updateUserProfile(
//     userId: string,
//     updates: Partial<UserProfile>,
//   ): Promise<UserProfile | null> {
//     const existing = await this.profileRepository.findOne({ where: { userId } });
//     if (existing) {
//       await this.profileRepository.update(existing.id, updates);
//       return await this.profileRepository.findOne({ where: { userId } });
//     }

//     const created = this.profileRepository.create({
//       userId,
//       ...updates,
//     });

//     return await this.profileRepository.save(created);
//   }

//   async updateLastLogin(id: string): Promise<void> {
//     await this.userRepository.update(id, { lastLogin: new Date() });
//   }

//   async getActiveUsers(limit?: number, offset?: number): Promise<User[]> {
//     return await this.userRepository.find({
//       where: { userStatus: UserStatus.ACTIVE },
//       relations: { profile: true, sessions: true },
//       take: limit,
//       skip: offset,
//       order: { createdAt: 'DESC' },
//     });
//   }

//   async getUserStats(): Promise<{
//     total: number;
//     active: number;
//     pending: number;
//     suspended: number;
//   }> {
//     const [total, active, pending, suspended] = await Promise.all([
//       this.userRepository.count(),
//       this.userRepository.count({ where: { userStatus: UserStatus.ACTIVE } }),
//       this.userRepository.count({ where: { userStatus: UserStatus.PENDING } }),
//       this.userRepository.count({ where: { userStatus: UserStatus.SUSPENDED } }),
//     ]);

//     return { total, active, pending, suspended };
//   }

//   async deactivateUser(id: string): Promise<void> {
//     await this.userRepository.update(id, { userStatus: UserStatus.SUSPENDED });
//   }

//   async reactivateUser(id: string): Promise<void> {
//     await this.userRepository.update(id, { userStatus: UserStatus.ACTIVE });
//   }

//   async deleteUser(id: string): Promise<void> {
//     await this.userRepository.delete(id);
//   }
// }
