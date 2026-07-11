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
import { Device } from './userDevice';
import { TokenStatus } from '../enum';

@Entity('verify_token')
@Index(['userId'])
@Index(['deviceId'])
@Index(['refreshToken'])
export class VerifyToken {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'user_id' })
  userId!: string;

  @Column({ type: 'uuid', name: 'device_id' })
  deviceId!: string;

  @Column({ type: 'boolean', name: 'otp_verify', default: false })
  otpVerify!: boolean;

  @Column({ type: 'boolean', name: 'profile_verify', default: false })
  profileVerify!: boolean;

  @Column({ type: 'enum', enum: TokenStatus, default: TokenStatus.UNAUTH })
  status!: TokenStatus;

  @Column({ type: 'varchar', length: 255, name: 'refresh_token', nullable: true })
  refreshToken?: string;

  @Column({ type: 'timestamp', name: 'expires_at', nullable: true })
  expiresAt?: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => User, (user) => user.verifyTokens, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: User;

  @ManyToOne(() => Device, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'device_id' })
  device?: Device;
}
