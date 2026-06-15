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

@Entity('vehicles')
@Index(['userId'])
export class Vehicle {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'user_id' })
  userId!: string;

  @Column({ type: 'text', name: 'car_brand', nullable: true })
  carBrand?: string;

  @Column({ type: 'text', name: 'car_model', nullable: true })
  carModel?: string;

  @Column({ type: 'text', name: 'car_model_year', nullable: true })
  carModelYear?: string;

  @Column({
    type: 'enum',
    enum: ['petrol', 'diesel', 'hybrid', 'electric'],
    name: 'fuel_type',
    nullable: true,
  })
  fuelType?: 'petrol' | 'diesel' | 'hybrid' | 'electric';

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => User, (user) => user.vehicles, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: User;
}
