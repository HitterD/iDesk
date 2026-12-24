import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    CreateDateColumn,
    Index,
    ManyToOne,
    JoinColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';

export enum AuditAction {
    // === AUTHENTICATION ===
    USER_LOGIN = 'USER_LOGIN',
    USER_LOGOUT = 'USER_LOGOUT',
    LOGIN_FAILED = 'LOGIN_FAILED',
    PASSWORD_CHANGE = 'PASSWORD_CHANGE',
    PASSWORD_RESET = 'PASSWORD_RESET',

    // === USER MANAGEMENT ===
    USER_CREATE = 'USER_CREATE',
    USER_UPDATE = 'USER_UPDATE',
    USER_DELETE = 'USER_DELETE',
    USER_ROLE_CHANGE = 'USER_ROLE_CHANGE',
    USER_BULK_IMPORT = 'USER_BULK_IMPORT',
    USER_STATUS_TOGGLE = 'USER_STATUS_TOGGLE',
    USER_SIGNATURE_UPDATE = 'USER_SIGNATURE_UPDATE',
    USER_SIGNATURE_DELETE = 'USER_SIGNATURE_DELETE',

    // === TICKETS ===
    CREATE_TICKET = 'CREATE_TICKET',
    UPDATE_TICKET = 'UPDATE_TICKET',
    DELETE_TICKET = 'DELETE_TICKET',
    ASSIGN_TICKET = 'ASSIGN_TICKET',
    STATUS_CHANGE = 'STATUS_CHANGE',
    PRIORITY_CHANGE = 'PRIORITY_CHANGE',
    TICKET_REPLY = 'TICKET_REPLY',
    TICKET_MERGE = 'TICKET_MERGE',
    TICKET_CANCEL = 'TICKET_CANCEL',
    BULK_UPDATE = 'BULK_UPDATE',

    // === KNOWLEDGE BASE ===
    ARTICLE_CREATE = 'ARTICLE_CREATE',
    ARTICLE_UPDATE = 'ARTICLE_UPDATE',
    ARTICLE_DELETE = 'ARTICLE_DELETE',
    ARTICLE_PUBLISH = 'ARTICLE_PUBLISH',

    // === SETTINGS ===
    SETTINGS_CHANGE = 'SETTINGS_CHANGE',
    SLA_CONFIG_CHANGE = 'SLA_CONFIG_CHANGE',

    // === ZOOM BOOKING ===
    ZOOM_BOOKING_CREATE = 'ZOOM_BOOKING_CREATE',
    ZOOM_BOOKING_CANCEL = 'ZOOM_BOOKING_CANCEL',
    ZOOM_BOOKING_RESCHEDULE = 'ZOOM_BOOKING_RESCHEDULE',

    // === AUTOMATION ===
    AUTOMATION_CREATE = 'AUTOMATION_CREATE',
    AUTOMATION_UPDATE = 'AUTOMATION_UPDATE',
    AUTOMATION_DELETE = 'AUTOMATION_DELETE',

    // === REPORTS ===
    REPORT_GENERATE = 'REPORT_GENERATE',
    REPORT_EXPORT = 'REPORT_EXPORT',

    // === PAGE ACCESS CONTROL ===
    PAGE_ACCESS_DENIED = 'PAGE_ACCESS_DENIED',
    PAGE_ACCESS_LOCKOUT = 'PAGE_ACCESS_LOCKOUT',

    // === ACCESS REQUEST ===
    ACCESS_REQUEST_CREATE = 'ACCESS_REQUEST_CREATE',
    ACCESS_REQUEST_APPROVE = 'ACCESS_REQUEST_APPROVE',
    ACCESS_REQUEST_REJECT = 'ACCESS_REQUEST_REJECT',
    ACCESS_TYPE_UPDATE = 'ACCESS_TYPE_UPDATE',

    // === E-FORM ===
    EFORM_REQUEST_CREATE = 'EFORM_REQUEST_CREATE',
    EFORM_APPROVE_MANAGER1 = 'EFORM_APPROVE_MANAGER1',
    EFORM_APPROVE_MANAGER2 = 'EFORM_APPROVE_MANAGER2',
    EFORM_REJECT = 'EFORM_REJECT',
    EFORM_FULFILL = 'EFORM_FULFILL',
    EFORM_CLOSED_WITHOUT_ACCESS = 'EFORM_CLOSED_WITHOUT_ACCESS',
    EFORM_DOCUMENT_NUMBER_UPDATE = 'EFORM_DOCUMENT_NUMBER_UPDATE',
    EFORM_GM_STEP_UPDATE = 'EFORM_GM_STEP_UPDATE',
    EFORM_SIGNED_UPLOAD = 'EFORM_SIGNED_UPLOAD',
    EFORM_SIGNED_REVISION = 'EFORM_SIGNED_REVISION',
    /** Someone opened the decrypted credentials of an e-form (the row never holds the secrets). */
    CREDENTIALS_VIEWED = 'CREDENTIALS_VIEWED',
    /** Someone opened a final e-form document; `newValue.copy` says whether that copy carries the password. */
    EFORM_DOCUMENT_DOWNLOADED = 'EFORM_DOCUMENT_DOWNLOADED',
    /** ICT corrected a final E-Form document: a new version, the earlier ones stay. */
    EFORM_DOCUMENT_REPAIRED = 'EFORM_DOCUMENT_REPAIRED',
    /** IT answered OK or issue on a request ticket in the requester's place. */
    REQUEST_CONFIRMED_ON_BEHALF = 'REQUEST_CONFIRMED_ON_BEHALF',
    REQUEST_APPROVE = 'REQUEST_APPROVE',
    HARDWARE_INSTALL_DONE = 'HARDWARE_INSTALL_DONE',
    /** The requester or IT changed a request's answers after filing it (before/after kept in the request history). */
    REQUEST_EDITED = 'REQUEST_EDITED',

    // === ICT BUDGET / HARDWARE REQUEST ===
    ICT_BUDGET_CREATE = 'ICT_BUDGET_CREATE',
    ICT_BUDGET_APPROVE = 'ICT_BUDGET_APPROVE',
    ICT_BUDGET_CANCEL = 'ICT_BUDGET_CANCEL',

    // === VPN ACCESS ===
    VPN_ACCESS_CREATE = 'VPN_ACCESS_CREATE',
    VPN_ACCESS_UPDATE = 'VPN_ACCESS_UPDATE',
    VPN_ACCESS_DELETE = 'VPN_ACCESS_DELETE',

    // === LOST & FOUND ===
    LOST_ITEM_CREATE = 'LOST_ITEM_CREATE',
    LOST_ITEM_STATUS_UPDATE = 'LOST_ITEM_STATUS_UPDATE',

    // === CONTRACT RENEWAL ===
    CONTRACT_CREATE = 'CONTRACT_CREATE',
    CONTRACT_UPDATE = 'CONTRACT_UPDATE',
    CONTRACT_DELETE = 'CONTRACT_DELETE',

    // === AUTOMATION ===
    AUTOMATION_TOGGLE = 'AUTOMATION_TOGGLE',

    // === PERMISSIONS ===
    PERMISSION_UPDATE = 'PERMISSION_UPDATE',
    PERMISSION_PRESET_CREATE = 'PERMISSION_PRESET_CREATE',
    PERMISSION_PRESET_UPDATE = 'PERMISSION_PRESET_UPDATE',
    PERMISSION_PRESET_DELETE = 'PERMISSION_PRESET_DELETE',

    // === SITES ===
    SITE_CREATE = 'SITE_CREATE',
    SITE_UPDATE = 'SITE_UPDATE',
    SITE_DELETE = 'SITE_DELETE',
    SITE_TV_TOKEN_GENERATE = 'SITE_TV_TOKEN_GENERATE',
    SITE_TV_TOKEN_REVOKE = 'SITE_TV_TOKEN_REVOKE',

    // === SLA CONFIG / BUSINESS HOURS ===
    BUSINESS_HOURS_UPDATE = 'BUSINESS_HOURS_UPDATE',
    HOLIDAY_REMOVE = 'HOLIDAY_REMOVE',

    // === IP WHITELIST ===
    IP_WHITELIST_CREATE = 'IP_WHITELIST_CREATE',
    IP_WHITELIST_UPDATE = 'IP_WHITELIST_UPDATE',
    IP_WHITELIST_DELETE = 'IP_WHITELIST_DELETE',

    // === GOOGLE SYNC ===
    SYNC_CONFIG_CREATE = 'SYNC_CONFIG_CREATE',
    SYNC_CONFIG_UPDATE = 'SYNC_CONFIG_UPDATE',
    SYNC_CONFIG_DELETE = 'SYNC_CONFIG_DELETE',
    GOOGLE_SYNC_TRIGGER = 'GOOGLE_SYNC_TRIGGER',

    // === TICKET SUPPORT ===
    TICKET_TEMPLATE_CREATE = 'TICKET_TEMPLATE_CREATE',
    TICKET_TEMPLATE_UPDATE = 'TICKET_TEMPLATE_UPDATE',
    TICKET_TEMPLATE_DELETE = 'TICKET_TEMPLATE_DELETE',
    TICKET_ATTRIBUTE_CREATE = 'TICKET_ATTRIBUTE_CREATE',
    TICKET_ATTRIBUTE_DELETE = 'TICKET_ATTRIBUTE_DELETE',
    TIME_ENTRY_CREATE = 'TIME_ENTRY_CREATE',
    TIME_ENTRY_UPDATE = 'TIME_ENTRY_UPDATE',
    TIME_ENTRY_DELETE = 'TIME_ENTRY_DELETE',

    // === INSTALLATION ===
    INSTALLATION_SCHEDULE_CREATE = 'INSTALLATION_SCHEDULE_CREATE',

    // === WORKLOAD ===
    WORKLOAD_PRIORITY_UPDATE = 'WORKLOAD_PRIORITY_UPDATE',
    WORKLOAD_RECALCULATE = 'WORKLOAD_RECALCULATE',

    // === NOTIFICATIONS ===  
    NOTIFICATION_PREFS_UPDATE = 'NOTIFICATION_PREFS_UPDATE',

    TICKET_NOTE_CREATE = 'TICKET_NOTE_CREATE',
    TICKET_NOTE_DELETE = 'TICKET_NOTE_DELETE',
    TICKET_NOTE_RENAME = 'TICKET_NOTE_RENAME',
    TICKET_NOTE_MEMBER_ADD = 'TICKET_NOTE_MEMBER_ADD',
    TICKET_NOTE_MEMBER_REMOVE = 'TICKET_NOTE_MEMBER_REMOVE',
    TICKET_NOTE_SOLUTION = 'TICKET_NOTE_SOLUTION',
    TICKET_NOTE_PUBLIC_SHARE = 'TICKET_NOTE_PUBLIC_SHARE',

    // === CSI ===
    CSI_RESPONSE_RESET = 'CSI_RESPONSE_RESET',
    CSI_PERIOD_CANCEL = 'CSI_PERIOD_CANCEL',
    CSI_PERIOD_RESTORE = 'CSI_PERIOD_RESTORE',
    CSI_PERIOD_PURGE = 'CSI_PERIOD_PURGE',

    // === SYSTEM MAINTENANCE ===
    SYSTEM_DATA_WIPE = 'SYSTEM_DATA_WIPE',
}

export enum AuditSeverity {
    LOW = 'LOW',           // Informational events (login, view)
    MEDIUM = 'MEDIUM',     // Standard operations (create, update)
    HIGH = 'HIGH',         // Important changes (delete, role change)
    CRITICAL = 'CRITICAL', // Security events (failed login, password change)
}

@Entity('audit_logs')
@Index(['userId', 'createdAt'])
@Index(['action', 'createdAt'])
@Index(['entityType', 'entityId'])
export class AuditLog {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column()
    userId: string;

    @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
    @JoinColumn({ name: 'userId' })
    user: User;

    @Column({ type: 'varchar', length: 50 })
    action: AuditAction;

    @Column({ type: 'varchar', length: 50 })
    entityType: string;

    /**
     * Identifier of the audited entity. Usually a uuid, but settings and report
     * events use a logical key ("mail.smtp", "storage.retention"), so the column
     * is varchar rather than uuid.
     */
    @Column({ type: 'varchar', length: 255, nullable: true })
    entityId: string;

    @Column({ type: 'jsonb', nullable: true })
    oldValue: Record<string, any>;

    @Column({ type: 'jsonb', nullable: true })
    newValue: Record<string, any>;

    @Column({ type: 'varchar', length: 50, nullable: true })
    ipAddress: string;

    @Column({ type: 'text', nullable: true })
    userAgent: string;

    @Column({
        type: 'varchar',
        length: 20,
        default: AuditSeverity.MEDIUM
    })
    severity: AuditSeverity;

    @Column({ type: 'text', nullable: true })
    description: string;

    @CreateDateColumn()
    createdAt: Date;
}
