import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn } from 'typeorm';

// What is kept after an account is deleted. Deliberately has no relation to
// User: a foreign key would either cascade this row away with the account or
// block the delete.
@Entity('deleted_users')
export class DeletedUser {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  // The deleted account's users.id.
  @Column({ type: 'uuid', name: 'user_uuid' })
  userUuid!: string;

  // The 8-digit public identifier (User.userId).
  @Column({ type: 'varchar', name: 'user_id', length: 8, nullable: true })
  userId?: string;

  // Not unique: one number can register and delete more than once.
  @Column({ type: 'varchar', name: 'phone_number', length: 20, nullable: true })
  phoneNumber?: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  username?: string;

  @Column({ type: 'varchar', length: 500 })
  reason!: string;

  @Column({ type: 'timestamptz', name: 'account_created_at' })
  accountCreatedAt!: Date;

  @CreateDateColumn({ type: 'timestamptz', name: 'deleted_at' })
  deletedAt!: Date;
}
