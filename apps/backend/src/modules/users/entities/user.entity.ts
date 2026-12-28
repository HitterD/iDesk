import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    CreateDateColumn,
    UpdateDateColumn,
    OneToMany,
    OneToOne,
    ManyToOne,
    JoinColumn,
    Index,
} from 'typeorm';
import { Ticket } from '../../ticketing/entities/ticket.entity';
import { TicketMessage } from '../../ticketing/entities/ticket-message.entity';
import { Department } from './department.entity';
import { UserRole } from '../enums/user-role.enum';
import { DeactivationReason } from '../account-status';
import type { EFormSignerMode } from '../eform-signer-mode';
import { Site } from '../../sites/entities/site.entity';
import { PermissionPreset } from '../../permissions/entities/permission-preset.entity';

@Entity('users')
@Index(['role'])
@Index(['isActive'])
export class User {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column({ unique: true })
    email: string;

    /**
     * Set when a human deliberately chose this email — the user themself via
     * PATCH /users/me/email, or an admin via the Edit User modal. Automated
     * writers (HRIS sync, CSV import) must leave the address alone once this is
     * set, otherwise the nightly sync would silently revert the change.
     */
    @Column({ type: 'timestamp', nullable: true })
    emailOverriddenAt: Date | null;

    // Who performed the override (user id). Kept for audit trail only.
    @Column({ type: 'varchar', nullable: true })
    emailOverriddenBy: string | null;

    @Column({ type: 'varchar', nullable: true })
    password?: string;

    @Column()
    fullName: string;

    @Column({
        type: 'enum',
        enum: UserRole,
        default: UserRole.AGENT,
    })
    role: UserRole;

    @Index('IDX_users_employee_id_unique', { unique: true, where: '"employeeId" IS NOT NULL' })
    @Column({ type: 'varchar', nullable: true })
    employeeId: string;

    @Column({ type: 'varchar', nullable: true })
    jobTitle: string;

    /** Which signers this person's own e-forms need; only an admin sets it (see request-flow/domain/signer-policy.ts). */
    @Column({ type: 'varchar', length: 16, default: 'AUTO' })
    eformSignerMode: EFormSignerMode;

    @Column({ type: 'varchar', nullable: true })
    phoneNumber: string;

    @Column({ type: 'varchar', nullable: true })
    departmentId: string;

    @Column({ type: 'varchar', nullable: true })
    avatarUrl: string;

    @Column({ type: 'varchar', nullable: true })
    signaturePath: string | null;

    @Column({ type: 'timestamp', nullable: true })
    signatureUpdatedAt: Date | null;

    @Column({ default: true })
    isActive: boolean;

    /** When the account was last switched off; cleared when it is switched back on. */
    @Column({ type: 'timestamp', nullable: true })
    deactivatedAt: Date | null;

    /** User id of the admin who switched it off; null for the HRIS sweep. */
    @Column({ type: 'varchar', nullable: true })
    deactivatedBy: string | null;

    /** A DeactivationReason (account-status.ts); null for accounts switched off before it was recorded. */
    @Column({ type: 'varchar', length: 32, nullable: true })
    deactivationReason: DeactivationReason | null;

    // M2: Last activity timestamp for activity indicator
    @Column({ type: 'timestamp', nullable: true })
    lastActiveAt: Date;

    // Wajib ganti password saat login (default 123456 / first login / reset admin)
    @Column({ default: false })
    mustChangePassword: boolean;

    // Timestamp konfirmasi panduan portal pengguna (role USER)
    @Column({ type: 'timestamp', nullable: true })
    guidebookAcknowledgedAt: Date | null;

    /**
     * Legacy refresh-token bcrypt hash. Superseded by the Redis refresh-session store
     * (`auth:refresh:*`); still written while `AUTH_REFRESH_SESSION_MODE` is `legacy` or
     * `dual`, and kept only until the cutover rollback window closes.
     *
     * @deprecated Removed by `RemoveLegacyRefreshTokenColumn` after cutover verification.
     */
    @Column({ type: 'varchar', nullable: true })
    hashedRefreshToken?: string | null;

    @ManyToOne(() => Department)
    @JoinColumn({ name: 'departmentId' })
    department: Department;

    // Site relation for multi-site isolation
    @Column({ type: 'varchar', nullable: true })
    siteId: string;

    @ManyToOne(() => Site, { nullable: true })
    @JoinColumn({ name: 'siteId' })
    site: Site;

    // Permission Preset tracking - which preset was last applied to this user.
    // Nullable: cleared when an admin removes the preset (user falls back to role defaults).
    @Column({ type: 'varchar', nullable: true })
    appliedPresetId: string | null;

    @Column({ type: 'varchar', nullable: true })
    appliedPresetName: string | null;

    @ManyToOne(() => PermissionPreset, { nullable: true })
    @JoinColumn({ name: 'appliedPresetId' })
    appliedPreset: PermissionPreset;

    // @OneToMany(() => Ticket, (ticket) => ticket.user)
    // tickets: Ticket[];

    // @OneToMany(() => TicketMessage, (message) => message.sender)
    // messages: TicketMessage[];

    @CreateDateColumn()
    createdAt: Date;

    @UpdateDateColumn()
    updatedAt: Date;

    // === Workload & Appraisal ===
    @Column({ type: 'int', default: 0 })
    appraisalPoints: number;
}

/**
 * The hash never leaves the server: any User that is serialized (HTTP responses such as a ticket's
 * message senders, socket payloads) drops it, while code still reads `user.password` for login.
 * Set on the prototype, not as a class member, so plain-object spreads of User keep their type.
 */
Object.defineProperty(User.prototype, 'toJSON', {
    value(this: User) {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { password, hashedRefreshToken, signaturePath, ...safe } = this;
        return { ...safe, hasSignature: Boolean(signaturePath) };
    },
    enumerable: false,
});
