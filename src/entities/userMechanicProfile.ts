import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { User } from './user';

export enum VerificationStatus {
  PENDING = 'pending',
  APPROVED = 'approved',
  REJECTED = 'rejected',
}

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

  @Column({ type: 'text', nullable: true })
  skill?: string;

  @Column({ type: 'text', name: 'vehicle_specialization', nullable: true })
  vehicleSpecialization?: string;

  @Column({ type: 'int', name: 'experience_years', nullable: true })
  experienceYears?: number;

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
}
