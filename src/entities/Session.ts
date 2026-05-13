import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from "typeorm";
import { UserProfile } from "./UserProfile";

export enum SessionStatus {
  ACTIVE = "active",
  EXPIRED = "expired",
  REVOKED = "revoked",
}

@Entity("sessions")
@Index(["userId", "status"])
@Index(["accessTokenHash"])
@Index(["refreshTokenHash"])
export class Session {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ type: "uuid" })
  userId!: string;

  @Column({ unique: true, nullable: true })
  accessTokenHash?: string; // Hashed access token for lookup

  @Column({ unique: true, nullable: true })
  refreshTokenHash?: string; // Hashed refresh token for lookup

  @Column({ type: "text", nullable: true })
  accessToken?: string; // Encrypted access token

  @Column({ type: "text", nullable: true })
  refreshToken?: string; // Encrypted refresh token

  @Column({ type: "timestamp" })
  accessTokenExpiresAt!: Date;

  @Column({ type: "timestamp" })
  refreshTokenExpiresAt!: Date;

  @Column({
    type: "enum",
    enum: SessionStatus,
    default: SessionStatus.ACTIVE,
  })
  status!: SessionStatus;

  @Column({ type: "inet", nullable: true })
  ipAddress?: string;

  @Column({ type: "text", nullable: true })
  userAgent?: string;

  @Column({ type: "jsonb", nullable: true })
  metadata?: Record<string, any>; // Additional session data

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;

  // Relations
  @ManyToOne(() => UserProfile, { onDelete: "CASCADE" })
  @JoinColumn({ name: "userId" })
  user!: UserProfile;

  // Virtual properties
  get isActive(): boolean {
    return (
      this.status === SessionStatus.ACTIVE &&
      new Date() < this.accessTokenExpiresAt
    );
  }

  get isExpired(): boolean {
    return (
      this.status === SessionStatus.EXPIRED ||
      new Date() > this.refreshTokenExpiresAt
    );
  }

  get isRefreshable(): boolean {
    return (
      this.status === SessionStatus.ACTIVE &&
      new Date() < this.refreshTokenExpiresAt
    );
  }
}
