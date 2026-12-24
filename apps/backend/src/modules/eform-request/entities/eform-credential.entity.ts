import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn, CreateDateColumn } from 'typeorm';
import { EFormRequest } from './eform-request.entity';
import { User } from '../../users/entities/user.entity';

@Entity('eform_credentials')
export class EFormCredential {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  eformRequestId: string;

  @ManyToOne(() => EFormRequest, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'eformRequestId' })
  eformRequest: EFormRequest;

  @Column({ type: 'text' })
  encryptedUsername: string;

  /** Null (with its iv and tag) only when `passwordKept` and iDesk never stored the password. */
  @Column({ type: 'text', nullable: true })
  encryptedPassword: string | null;

  @Column()
  iv: string;

  @Column()
  authTag: string;

  @Column({ type: 'varchar', nullable: true })
  passwordIv: string | null;

  @Column({ type: 'varchar', nullable: true })
  passwordAuthTag: string | null;

  /** IT said the password the user already has stays valid; one stored earlier for this request is carried over. */
  @Column({ type: 'boolean', default: false })
  passwordKept: boolean;

  @Column({ type: 'varchar', nullable: true })
  vpnServer: string;

  @Column({ type: 'text', nullable: true })
  notes: string;

  @Column()
  provisionedById: string;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'provisionedById' })
  provisionedBy: User;

  @CreateDateColumn()
  provisionedAt: Date;

  @Column({ type: 'timestamp', nullable: true })
  accessCreatedAt: Date;

  @Column({ type: 'timestamp', nullable: true })
  accessExpiresAt: Date;
}
