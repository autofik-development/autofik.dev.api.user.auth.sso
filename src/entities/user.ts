import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany,
  OneToOne,
} from 'typeorm';
import { Session } from './session';
import { AuditLog } from './auditLog';
import { AuthIdentity } from './authIdentity';
import { UserProfile } from './userProfile';

export enum UserStatus {
  ACTIVE = 'active',
  PENDING = 'pending',
  SUSPENDED = 'suspended',
}

export enum UserRole {
  USER = 'user',
  MECHANIC = 'mechanic',
  GARAGE = 'garage',
}

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'authentik_user_id', nullable: true })
  authentikUserId?: string;

  @Column({ name: 'service_code', default: 'USC' })
  serviceCode!: string;

  @Column({
    type: 'enum',
    enum: UserRole,
    default: UserRole.USER,
  })
  role!: UserRole;

  @Column({ name: 'phone_number', nullable: true })
  phoneNumber?: string;

  @Column({ nullable: true })
  email?: string;

  @Column({
    type: 'enum',
    enum: UserStatus,
    name: 'user_status',
    default: UserStatus.ACTIVE,
  })
  userStatus!: UserStatus;

  @Column({ name: 'referral_code', nullable: true })
  referralCode?: string;

  @Column({ type: 'timestamp', name: 'last_login', nullable: true })
  lastLogin?: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @OneToMany(() => Session, (session) => session.user)
  sessions!: Session[];

  @OneToMany(() => AuditLog, (auditLog) => auditLog.user)
  auditLogs!: AuditLog[];

  @OneToMany(() => AuthIdentity, (identity) => identity.user)
  authIdentities!: AuthIdentity[];

  @OneToOne(() => UserProfile, (profile) => profile.user)
  profile?: UserProfile;
}
