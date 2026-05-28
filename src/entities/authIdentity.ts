import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { User } from './user';

export enum AuthProvider {
  TELEGRAM = 'telegram',
  FACEBOOK = 'facebook',
}

@Entity('auth_identities')
@Index(['provider', 'providerUserId'])
export class AuthIdentity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'user_id', nullable: true })
  userId?: string;

  @Column({
    type: 'enum',
    enum: AuthProvider,
  })
  provider!: AuthProvider;

  @Column({ name: 'provider_user_id' })
  providerUserId!: string;

  @Column({ name: 'provider_chat_id', nullable: true })
  providerChatId?: string;

  @Column({ name: 'provider_username', nullable: true })
  providerUsername?: string;

  @Column({ name: 'is_verified', default: false })
  isVerified!: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @ManyToOne(() => User, (user) => user.authIdentities, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'user_id' })
  user?: User;
}
