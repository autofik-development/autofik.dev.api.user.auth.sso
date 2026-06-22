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

@Entity('mechanic_skills')
@Index(['mechanicProfileId'])
export class MechanicSkill {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'mechanic_profile_id' })
  mechanicProfileId!: string;

  @Column({ type: 'text', array: true, name: 'skill_tags' })
  skillTags!: string[];

  @Column({ type: 'text', name: 'vehicle_specialization', nullable: true })
  vehicleSpecialization?: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @ManyToOne(() => MechanicProfile, (mechanicProfile) => mechanicProfile.skills, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'mechanic_profile_id' })
  mechanicProfile?: MechanicProfile;
}
