import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  OneToMany,
} from 'typeorm';
import { Mechanic } from './mechanic';
import { MechanicType } from '../enum';
import { MechanicSkillService } from './mechanicSkillService';

@Entity('mechanic_profiles')
export class MechanicProfile {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'mechanic_id' })
  mechanicId!: string;

  @Column({ type: 'varchar', name: 'full_name', length: 100, nullable: true })
  fullName?: string;

  @Column({ type: 'varchar', name: 'email', length: 255, nullable: true })
  email?: string;

  @Column({ type: 'date', name: 'dob', nullable: true })
  dob?: Date;

  @Column({ type: 'varchar', name: 'profile_image', length: 255, nullable: true })
  profileImage?: string;

  @Column({
    type: 'enum',
    enum: MechanicType,
    name: 'mechanic_type',
    nullable: true,
  })
  mechanicType?: MechanicType;

  @Column({ type: 'text', name: 'address', nullable: true })
  address?: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => Mechanic, (mechanic) => mechanic.profile, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'mechanic_id' })
  mechanic?: Mechanic;

  @OneToMany(() => MechanicSkillService, (skill) => skill.mechanicProfile)
  skills!: MechanicSkillService[];
}
