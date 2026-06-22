import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  OneToMany,
  Index,
} from 'typeorm';
import { User } from './user';
import { VerificationStatus, MechanicRole } from '../enum';
import { MechanicSkill } from './userMechanicSkill';

@Entity('mechanic_profiles')
@Index(['userId'])
@Index(['verificationStatus'])
export class MechanicProfile {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'user_id' })
  userId!: string;

  @Column({ type: 'varchar', name: 'full_name', length: 30 })
  fullName!: string;

  @Column({ type: 'varchar', name: 'phone_number', length: 20, nullable: true })
  phoneNumber?: string;

  @Column({ type: 'varchar', length: 30, nullable: true })
  email?: string;

  @Column({
    type: 'enum',
    enum: MechanicRole,
    name: 'mechanic_role',
    nullable: true,
  })
  mechanicRole?: MechanicRole;

  @Column({ type: 'varchar', name: 'referral_code', length: 20, nullable: true, unique: true })
  referralCode?: string;

  @Column({
    type: 'enum',
    name: 'kyc_status',
    enum: VerificationStatus,
    default: VerificationStatus.PENDING,
  })
  kycStatus!: VerificationStatus;

  @Column({ type: 'text', name: 'address', nullable: true })
  address?: string;

  @Column({ type: 'decimal', name: 'base_latitude', precision: 10, scale: 8, nullable: true })
  baseLatitude?: string;

  @Column({ type: 'decimal', name: 'base_longitude', precision: 11, scale: 8, nullable: true })
  baseLongitude?: string;

  @Column({ type: 'decimal', name: 'current_latitude', precision: 10, scale: 8, nullable: true })
  currentLatitude?: string;

  @Column({ type: 'decimal', name: 'current_longitude', precision: 11, scale: 8, nullable: true })
  currentLongitude?: string;

  @Column({ type: 'text', name: 'current_h3_index', nullable: true })
  currentH3Index?: string;

  @Column({ type: 'int', name: 'service_radius_km', nullable: true })
  serviceRadiusKm?: number;

  @Column({ type: 'boolean', name: 'available_status', default: false })
  availableStatus!: boolean;

  @Column({
    type: 'enum',
    name: 'verification_status',
    enum: VerificationStatus,
    default: VerificationStatus.PENDING,
  })
  verificationStatus!: VerificationStatus;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => User, (user) => user.mechanicProfile, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: User;

  @OneToMany(() => MechanicSkill, (skill) => skill.mechanicProfile)
  skills!: MechanicSkill[];
}
