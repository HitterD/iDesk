import { ConflictException, Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { BCRYPT_ROUNDS } from '../../shared/core/config/security.config';
import { Site } from '../sites/entities/site.entity';
import { Department } from '../users/entities/department.entity';
import { User } from '../users/entities/user.entity';
import { UserRole } from '../users/enums/user-role.enum';
import { HrisEmployee, HrisGatewayAdapter } from './hris-gateway.adapter';
import { DEFAULT_HRIS_PASSWORD, resolveRole, resolveSiteCode } from './hris-mapping';
import { PermissionsService } from '../permissions/permissions.service';
import { maskIdentifier } from '../../shared/security/sensitive-data';
import { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/entities/audit-log.entity';
import { activationFields, deactivationFields, DeactivationReason, normalizeNik, USER_SESSIONS_REVOKE_EVENT } from '../users/account-status';

export interface HrisSyncSummary {
    created: number;
    updated: number;
    skipped: number;
    errors: string[];
}

/** A linked iDesk user, as listed in the HRIS sweep report and the admin's account check. */
export interface HrisLinkedUser {
    id: string;
    fullName: string;
    email: string;
    employeeId: string;
    deactivatedAt?: Date | null;
    deactivationReason?: string | null;
}

export interface HrisDisableSummary {
    disabled: number;
    /** Active users whose NIK is not in the HRIS roster at all: reported for an admin to check, never switched off. */
    missing: HrisLinkedUser[];
    errors: string[];
}

export interface HrisAccountCheck {
    /** Employees in the roster without a leaving date. */
    activeEmployees: number;
    /** Switched-off iDesk users whose NIK HRIS lists as active: an admin may switch them back on. */
    reactivationCandidates: HrisLinkedUser[];
    /** Active iDesk users whose NIK is not in the HRIS roster. */
    missingFromHris: HrisLinkedUser[];
    errors: string[];
}

/** Per normalised NIK: ACTIVE when any HRIS record for it has no leaving date (a rehire keeps the old record). */
type HrisRoster = Map<string, 'ACTIVE' | 'DEPARTED'>;

/** Reason a switched-off account was brought back by HRIS, for the audit trail. */
export type HrisReactivationSource = 'sync' | 'login';

const MAX_PAGES = 500;
/** Abort the departed sweep if it would disable more than this share of active HRIS users at once. */
const MAX_DISABLE_RATIO = 0.2;
/** Below this many linked users the ratio guard is too coarse to be meaningful. */
const MIN_USERS_FOR_RATIO_GUARD = 10;

@Injectable()
export class HrisSyncService {
    private readonly logger = new Logger(HrisSyncService.name);
    private syncRunning = false;

    constructor(
        private readonly gateway: HrisGatewayAdapter,
        @InjectRepository(User) private readonly userRepo: Repository<User>,
        @InjectRepository(Site) private readonly siteRepo: Repository<Site>,
        @InjectRepository(Department) private readonly departmentRepo: Repository<Department>,
        private readonly permissionsService: PermissionsService,
        @Optional() private readonly auditService?: AuditService,
        @Optional() private readonly eventEmitter?: EventEmitter2,
    ) {}

    @Cron('0 2 * * *', { timeZone: 'Asia/Jakarta', name: 'hris-daily-sync' })
    async scheduledSync(): Promise<void> {
        if (!this.gateway.isConfigured()) return;

        try {
            const summary = await this.syncAll();
            this.logger.log(`HRIS sync completed: created=${summary.created}, updated=${summary.updated}, skipped=${summary.skipped}, errors=${summary.errors.length}`);
        } catch (error: any) {
            this.logger.error(`HRIS scheduled sync failed: ${error.message}`);
        }
    }

    @Cron('0 3 * * *', { timeZone: 'Asia/Jakarta', name: 'hris-daily-disable-departed' })
    async scheduledDisableDeparted(): Promise<void> {
        if (!this.gateway.isConfigured()) return;

        try {
            const summary = await this.disableDepartedEmployees();
            this.logger.log(
                `HRIS disable-departed completed: disabled=${summary.disabled}, missing=${summary.missing.length}, errors=${summary.errors.length}`,
            );
            if (summary.missing.length > 0) {
                this.logger.warn(
                    `HRIS roster has no record of ${summary.missing.length} active user(s); left active, see Akun vs HRIS in user management`,
                );
            }
        } catch (error: any) {
            this.logger.error(`HRIS scheduled disable-departed failed: ${error.message}`);
        }
    }

    async syncAll(): Promise<HrisSyncSummary> {
        if (this.syncRunning) {
            throw new ConflictException('HRIS sync is already running');
        }

        this.syncRunning = true;
        try {
            const summary: HrisSyncSummary = { created: 0, updated: 0, skipped: 0, errors: [] };
            const siteByCode = await this.loadSiteMap();
            let fetched = 0;
            let total = Number.MAX_SAFE_INTEGER;

            for (let page = 1; page <= MAX_PAGES && fetched < total; page++) {
                const result = await this.gateway.getEmployeesPage(page);
                if (!result || !Array.isArray(result.data)) {
                    summary.errors.push(`page ${page}: fetch failed`);
                    break;
                }

                total = result.total;
                fetched += result.data.length;
                if (result.data.length === 0) break;

                for (const employee of result.data) {
                    try {
                        const action = await this.upsertEmployee(employee, siteByCode);
                        summary[action]++;
                    } catch (error: any) {
                        summary.errors.push(`${maskIdentifier(employee.nik_hris || 'unknown')}: ${error.message}`);
                    }
                }
            }

            return summary;
        } finally {
            this.syncRunning = false;
        }
    }

    async provisionEmployee(employee: HrisEmployee): Promise<User> {
        if (!employee.nik_hris || !employee.nama_karyawan) {
            throw new Error('HRIS employee is missing NIK or name');
        }

        return this.provisionEmployeeFromSiteMap(employee, await this.loadSiteMap());
    }

    private async upsertEmployee(
        employee: HrisEmployee,
        siteByCode: Map<string, Site>,
    ): Promise<'created' | 'updated' | 'skipped'> {
        if (!employee.nik_hris || employee.tgl_keluar) return 'skipped';

        const existing = await this.userRepo.findOne({ where: { employeeId: employee.nik_hris.trim() } });
        if (existing) {
            // Existing profiles are left as they are, except an account the sweep switched off while
            // HRIS now lists the employee as active again.
            return (await this.reactivateIfHrisDeactivated(existing, 'sync')) ? 'updated' : 'skipped';
        }

        await this.provisionEmployeeFromSiteMap(employee, siteByCode);
        return 'created';
    }

    private async provisionEmployeeFromSiteMap(employee: HrisEmployee, siteByCode: Map<string, Site>): Promise<User> {
        if (!employee.nama_karyawan) {
            throw new Error('HRIS employee is missing name');
        }

        const siteId = this.resolveSiteId(employee.lokasi, siteByCode);
        const departmentId = await this.findOrCreateDepartment(employee.nama_departemen, siteId);
        const role = resolveRole(employee.nama_departemen);
        const presetId = await this.permissionsService.resolveDefaultPresetId(role);
        if (!presetId) {
            throw new Error(`No active default permission preset for role ${role}`);
        }
        const preset = await this.permissionsService.getPresetById(presetId);
        const user = this.userRepo.create({
            email: await this.resolveUniqueEmail(employee),
            fullName: employee.nama_karyawan,
            employeeId: employee.nik_hris,
            role,
            appliedPresetId: preset.id,
            appliedPresetName: preset.name,
            siteId: siteId ?? undefined,
            departmentId: departmentId ?? undefined,
            jobTitle: employee.nama_jabatan ?? undefined,
            password: await bcrypt.hash(DEFAULT_HRIS_PASSWORD, BCRYPT_ROUNDS),
            isActive: true,
        });

        const savedUser = await this.userRepo.save(user);
        await this.permissionsService.applyPresetToUser(savedUser.id, preset.id);
        return savedUser;
    }

    /**
     * Switches off local users whom HRIS lists with a leaving date (tgl_keluar). Never deletes, records
     * the reason (HRIS_DEPARTED), audits it and ends the user's sessions at once. A user whose NIK is
     * simply absent from the roster is only reported: an incomplete roster or a NIK typed differently
     * must not lock out someone who still works here.
     */
    async disableDepartedEmployees(): Promise<HrisDisableSummary> {
        const summary: HrisDisableSummary = { disabled: 0, missing: [], errors: [] };
        const roster = await this.fetchRoster(summary.errors);
        if (roster === null) {
            return summary;
        }

        const linkedUsers = await this.userRepo
            .createQueryBuilder('user')
            .where('user.employeeId IS NOT NULL')
            .andWhere('user.isActive = :isActive', { isActive: true })
            .getMany();
        const departedUsers = linkedUsers.filter((user) => roster.get(normalizeNik(user.employeeId)) === 'DEPARTED');
        summary.missing = linkedUsers
            .filter((user) => !roster.has(normalizeNik(user.employeeId)))
            .map((user) => this.toLinkedUser(user));

        // Fail closed: a Gateway glitch must not look like a mass resignation.
        if (
            linkedUsers.length >= MIN_USERS_FOR_RATIO_GUARD &&
            departedUsers.length > linkedUsers.length * MAX_DISABLE_RATIO
        ) {
            summary.errors.push(
                `aborted: ${departedUsers.length}/${linkedUsers.length} users would be disabled (limit ${MAX_DISABLE_RATIO * 100}%)`,
            );
            this.logger.error(`HRIS departed sweep aborted: ${summary.errors[0]}`);
            return summary;
        }

        for (const user of departedUsers) {
            try {
                if (!user.appliedPresetId) {
                    const presetId = await this.permissionsService.resolveDefaultPresetId(user.role as UserRole);
                    if (!presetId) {
                        throw new Error(`No active default permission preset for role ${user.role}`);
                    }
                    await this.permissionsService.applyPresetToUser(user.id, presetId);
                }
                await this.userRepo.update(user.id, {
                    ...deactivationFields(DeactivationReason.HRIS_DEPARTED, null),
                    hashedRefreshToken: null,
                });
                this.eventEmitter?.emit(USER_SESSIONS_REVOKE_EVENT, { userId: user.id });
                this.auditService?.logAsync({
                    userId: 'system',
                    action: AuditAction.USER_STATUS_TOGGLE,
                    entityType: 'user',
                    entityId: user.id,
                    oldValue: { isActive: true },
                    newValue: { isActive: false, reason: DeactivationReason.HRIS_DEPARTED },
                    description: `User ${user.fullName} deactivated: HRIS lists a leaving date`,
                });
                summary.disabled++;
            } catch (error: any) {
                summary.errors.push(`${maskIdentifier(user.employeeId || 'unknown')}: ${error.message}`);
            }
        }

        return summary;
    }

    /**
     * Compares iDesk accounts with the HRIS roster for the admin: switched-off users HRIS lists as
     * active (they may be switched back on), and active users HRIS has no record of. Changes nothing.
     */
    async accountCheck(): Promise<HrisAccountCheck> {
        const check: HrisAccountCheck = { activeEmployees: 0, reactivationCandidates: [], missingFromHris: [], errors: [] };
        const roster = await this.fetchRoster(check.errors);
        if (roster === null) return check;

        check.activeEmployees = [...roster.values()].filter((status) => status === 'ACTIVE').length;
        const linkedUsers = await this.userRepo
            .createQueryBuilder('user')
            .where('user.employeeId IS NOT NULL')
            .orderBy('user.fullName', 'ASC')
            .getMany();
        for (const user of linkedUsers) {
            const status = roster.get(normalizeNik(user.employeeId));
            if (user.isActive === false && status === 'ACTIVE') {
                check.reactivationCandidates.push(this.toLinkedUser(user));
            } else if (user.isActive !== false && status === undefined) {
                check.missingFromHris.push(this.toLinkedUser(user));
            }
        }
        return check;
    }

    /**
     * Switches an account back on when the HRIS sweep switched it off and HRIS now says the employee is
     * active (sync) or eligible (login). Accounts an admin or an import switched off stay off.
     */
    async reactivateIfHrisDeactivated(user: User, source: HrisReactivationSource): Promise<boolean> {
        if (user.isActive !== false || user.deactivationReason !== DeactivationReason.HRIS_DEPARTED) return false;

        await this.userRepo.update(user.id, activationFields());
        this.auditService?.logAsync({
            userId: 'system',
            action: AuditAction.USER_STATUS_TOGGLE,
            entityType: 'user',
            entityId: user.id,
            oldValue: { isActive: false, reason: DeactivationReason.HRIS_DEPARTED },
            newValue: { isActive: true },
            description: `User ${user.fullName} reactivated: HRIS lists the employee as active (${source})`,
        });
        this.logger.log(`Reactivated HRIS-deactivated user ${maskIdentifier(user.employeeId || 'unknown')} (${source})`);
        return true;
    }

    private toLinkedUser(user: User): HrisLinkedUser {
        return {
            id: user.id,
            fullName: user.fullName,
            email: user.email,
            employeeId: user.employeeId,
            deactivatedAt: user.deactivatedAt ?? null,
            deactivationReason: user.deactivationReason ?? null,
        };
    }

    /** Whole roster or null (with the reason in `errors`) when it cannot be trusted. */
    private async fetchRoster(errors: string[]): Promise<HrisRoster | null> {
        const roster: HrisRoster = new Map();
        let fetched = 0;
        let total = Number.MAX_SAFE_INTEGER;

        for (let page = 1; page <= MAX_PAGES && fetched < total; page++) {
            const result = await this.gateway.getEmployeesPage(page);
            if (!result || !Array.isArray(result.data)) {
                errors.push(`page ${page}: fetch failed`);
                return null;
            }

            total = result.total;
            fetched += result.data.length;
            if (result.data.length === 0) break;

            for (const employee of result.data) {
                const nik = normalizeNik(employee.nik_hris);
                if (!nik) continue;
                if (!employee.tgl_keluar) roster.set(nik, 'ACTIVE');
                else if (!roster.has(nik)) roster.set(nik, 'DEPARTED');
            }
        }

        // An empty or truncated roster is a Gateway problem, not a mass departure.
        if (![...roster.values()].includes('ACTIVE')) {
            errors.push('aborted: Gateway returned no active employees');
            return null;
        }
        if (fetched < total) {
            errors.push(`aborted: roster truncated (${fetched}/${total})`);
            return null;
        }
        return roster;
    }

    private async loadSiteMap(): Promise<Map<string, Site>> {
        const sites = await this.siteRepo.find();
        return new Map(sites.map((site) => [site.code.toUpperCase(), site]));
    }

    private resolveSiteId(lokasi: string | null | undefined, sites: Map<string, Site>): string | null {
        const code = resolveSiteCode(lokasi);
        return code ? sites.get(code)?.id ?? null : null;
    }

    private async findOrCreateDepartment(nama: string | null, siteId: string | null): Promise<string | null> {
        const name = nama?.trim();
        if (!name) return null;

        const code = name.toUpperCase();
        let department = await this.departmentRepo.findOne({ where: { code } });
        if (!department) {
            department = await this.departmentRepo.save(
                this.departmentRepo.create({ name, code, siteId: siteId ?? undefined }),
            );
        }
        return department.id;
    }

    private async resolveUniqueEmail(employee: HrisEmployee): Promise<string> {
        const baseNik = (employee.nik_hris || 'user').trim().replace(/\s+/g, '.').toLowerCase();
        const email = employee.email?.trim().toLowerCase();
        if (email) {
            const existing = await this.userRepo.findOne({
                where: { email, employeeId: Not(employee.nik_hris) },
            });
            if (!existing) return email;

            this.logger.warn(
                `HRIS email ${maskIdentifier(email)} for NIK ${maskIdentifier(employee.nik_hris)} ` +
                `is already used by another user; falling back to @hris.local`,
            );
        }

        const fallback = `${baseNik}@hris.local`;
        const existingFallback = await this.userRepo.findOne({
            where: { email: fallback, employeeId: Not(employee.nik_hris) },
        });
        if (!existingFallback) return fallback;

        for (let i = 1; i <= 100; i++) {
            const candidate = `${baseNik}.${i}@hris.local`;
            const taken = await this.userRepo.findOne({
                where: { email: candidate, employeeId: Not(employee.nik_hris) },
            });
            if (!taken) return candidate;
        }

        return `${baseNik}.${Date.now()}@hris.local`;
    }
}
