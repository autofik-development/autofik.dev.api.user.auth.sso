import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { UserProfile } from './userProfile';

export enum AuditAction {
  LOGIN = 'login',
  LOGOUT = 'logout',
  REGISTER = 'register',
  PASSWORD_CHANGE = 'password_change',
  PROFILE_UPDATE = 'profile_update',
  TOKEN_REFRESH = 'token_refresh',
  TOKEN_REVOKE = 'token_revoke',
  SESSION_CREATE = 'session_create',
  SESSION_DESTROY = 'session_destroy',
}

export enum AuditResource {
  USER = 'user',
  SESSION = 'session',
  TOKEN = 'token',
  PROFILE = 'profile',
}

@Entity('audit_logs')
@Index(['userId', 'action'])
@Index(['resource', 'resourceId'])
@Index(['createdAt'])
export class AuditLog {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', nullable: true })
  userId?: string | null;

  @Column({
    type: 'enum',
    enum: AuditAction,
  })
  action!: AuditAction;

  @Column({
    type: 'enum',
    enum: AuditResource,
  })
  resource!: AuditResource;

  @Column({ type: 'uuid', nullable: true })
  resourceId?: string; // ID of the affected resource

  @Column({ type: 'text', nullable: true })
  description?: string;

  @Column({ type: 'jsonb', nullable: true })
  oldValues?: Record<string, any>; // Previous values (for updates)

  @Column({ type: 'jsonb', nullable: true })
  newValues?: Record<string, any>; // New values (for updates/creates)

  @Column({ type: 'jsonb', nullable: true })
  metadata?: Record<string, any>; // Additional context

  @Column({ type: 'inet', nullable: true })
  ipAddress?: string;

  @Column({ type: 'text', nullable: true })
  userAgent?: string;

  @Column({ type: 'boolean', default: false })
  success!: boolean; // Whether the action was successful

  @Column({ type: 'text', nullable: true })
  errorMessage?: string; // Error message if action failed

  @CreateDateColumn()
  createdAt!: Date;

  // Relations
  @ManyToOne(() => UserProfile, { nullable: true, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user?: UserProfile;
}
