import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany,
  OneToOne,
} from 'typeorm';
import { AuthIdentity } from './userAuthIdentity';
import { UserProfile } from './userProfile';
import { Vehicle } from './userVehicle';
import { Device } from './userDevice';
import { OtpVerification } from './userVerifyOtp';
import { VerifyProfile } from './userVerifyProfile';
import { VerifyToken } from './userVerifyToken';
import { MechanicProfile } from './userMechanicProfile';
import { GarageProfile } from './userGarageProfile';

export enum UserStatus {
  ACTIVE = 'active',
  PENDING = 'pending',
  SUSPENDED = 'suspended',
}

export enum UserRole {
  USER = 'user',
  ADMIN = 'admin',
  MECHANIC = 'mechanic',
  GARAGE = 'garage',
}

export enum LoginType {
  TELEGRAM = 'telegram',
  FACEBOOK = 'facebook',
  PHONE = 'phone',
  EMAIL = 'email',
}

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', name: 'authentik_user_id', length: 255, nullable: true, unique: true })
  authentikUserId?: string;

  @Column({
    type: 'enum',
    enum: UserRole,
    default: UserRole.USER,
  })
  role!: UserRole;

  @Column({ type: 'varchar', name: 'phone_number', length: 20, nullable: true })
  phoneNumber?: string;

  @Column({
    type: 'enum',
    enum: LoginType,
    name: 'login_type',
    default: LoginType.TELEGRAM,
  })
  loginType!: LoginType;

  @Column({ type: 'varchar', name: 'referral_code', length: 50, nullable: true, unique: true })
  referralCode?: string;

  @Column({
    type: 'enum',
    enum: UserStatus,
    name: 'user_status',
    default: UserStatus.PENDING,
  })
  userStatus!: UserStatus;

  @Column({ type: 'timestamp', name: 'last_login', nullable: true })
  lastLogin?: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @OneToMany(() => AuthIdentity, (identity) => identity.user)
  authIdentities!: AuthIdentity[];

  @OneToOne(() => UserProfile, (profile) => profile.user)
  profile?: UserProfile;

  @OneToMany(() => Vehicle, (vehicle) => vehicle.user)
  vehicles!: Vehicle[];

  @OneToMany(() => Device, (device) => device.user)
  devices!: Device[];

  @OneToMany(() => OtpVerification, (verifyOtp) => verifyOtp.user)
  verifyOtps!: OtpVerification[];

  @OneToMany(() => VerifyProfile, (verifyProfile) => verifyProfile.user)
  verifyProfiles!: VerifyProfile[];

  @OneToMany(() => VerifyToken, (verifyToken) => verifyToken.user)
  verifyTokens!: VerifyToken[];

  @OneToOne(() => MechanicProfile, (mechanicProfile) => mechanicProfile.user)
  mechanicProfile?: MechanicProfile;

  @OneToOne(() => GarageProfile, (garageProfile) => garageProfile.user)
  garageProfile?: GarageProfile;
}
