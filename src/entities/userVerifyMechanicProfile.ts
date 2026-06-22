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
import { MechanicProfile } from './userMechanicProfile';

@Entity('verify_mechanic_profiles')
@Index(['userId'])
@Index(['mechanicProfileId'])
export class VerifyMechanicProfile {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'user_id' })
  userId!: string;

  @Column({ type: 'uuid', name: 'mechanic_profile_id' })
  mechanicProfileId!: string;

  @Column({ type: 'boolean', default: false })
  verified!: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: User;

  @ManyToOne(() => MechanicProfile, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'mechanic_profile_id' })
  mechanicProfile?: MechanicProfile;
}
