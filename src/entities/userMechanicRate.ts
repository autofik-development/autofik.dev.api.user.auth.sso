import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { MechanicProfile } from './userMechanicProfile';

@Entity('mechanic_rates')
@Index(['mechanicProfileId'])
export class MechanicRate {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'mechanic_profile_id' })
  mechanicProfileId!: string;

  @Column({ type: 'decimal', name: 'rating_avg', precision: 3, scale: 2, nullable: true })
  ratingAvg?: string;

  @Column({ type: 'int', name: 'rating_count', default: 0 })
  ratingCount!: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @ManyToOne(() => MechanicProfile, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'mechanic_profile_id' })
  mechanicProfile?: MechanicProfile;
}
