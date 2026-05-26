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
import { UserProfile } from './userProfile';

@Entity('user_auth_providers')
@Index(['provider', 'providerUserId'])
export class UserAuthProvider {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', nullable: true })
  userId?: string;

  @Column()
  provider!: string; // e.g. 'telegram'

  @Column()
  providerUserId!: string; // external provider user id

  @Column({ nullable: true })
  providerUsername?: string;

  @Column({ nullable: true })
  providerDisplayName?: string;

  @Column({ nullable: true })
  providerEmail?: string;

  @Column({ type: 'jsonb', nullable: true })
  metadata?: Record<string, any>;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;

  @ManyToOne(() => UserProfile, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'userId' })
  user?: UserProfile;
}
