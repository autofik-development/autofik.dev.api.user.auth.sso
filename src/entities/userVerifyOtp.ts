import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { User } from './user';

export enum Channel {
  OTP_TELEGRAM = 'otp_telegram',
  OTP_SMS = 'otp_sms',
}

@Entity('verify_otp')
@Index(['userId'])
@Index(['otpToken'])
export class OtpVerification {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'user_id', nullable: true })
  userId?: string;

  @Column({ type: 'enum', enum: Channel, name: 'channel', nullable: true })
  channel?: Channel;

  @Column({ type: 'boolean', name: 'verified', default: false })
  verified!: boolean;

  @Column({ type: 'text', name: 'otp_token', nullable: true })
  otpToken?: string;

  @Column({ type: 'timestamp', name: 'otp_token_exp', nullable: true })
  otpTokenExp?: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => User, (user) => user.verifyOtps, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: User;
}
