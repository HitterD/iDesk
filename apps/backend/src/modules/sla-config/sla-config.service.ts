import { BadRequestException, Injectable, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SlaConfig } from '../../modules/ticketing/entities/sla-config.entity';
import { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/entities/audit-log.entity';
import { CacheService } from '../../shared/core/cache/cache.service';
import { DEFAULT_SLA_CONFIGS, SLA_CONFIG_CACHE_KEY } from './sla-defaults';

export interface SlaConfigChanges { resolutionTimeMinutes?: number; responseTimeMinutes?: number; businessHoursOnly?: boolean }
export interface NewSlaConfig extends SlaConfigChanges { priority: string; resolutionTimeMinutes: number }

@Injectable()
export class SlaConfigService implements OnModuleInit {
    private static readonly CACHE_KEY = SLA_CONFIG_CACHE_KEY;
    private static readonly CACHE_TTL = 60; // 1 min — SLA is hot, but rarely changes

    constructor(
        private readonly auditService: AuditService,
        @InjectRepository(SlaConfig)
        private slaConfigRepo: Repository<SlaConfig>,
        private readonly cacheService: CacheService,
    ) { }

    async onModuleInit() {
        // Seed default SLA configs if not exists
        const count = await this.slaConfigRepo.count();
        if (count === 0) {
            await this.slaConfigRepo.save(DEFAULT_SLA_CONFIGS.map((cfg) => ({ ...cfg })));
        }
    }

    findAll() {
        // P1 perf: SLA config is referenced by every ticket-create (startSlaClock)
        // and the SLA monitor cron. 60s cache drops a hot DB read.
        return this.cacheService.getOrSet(
            SlaConfigService.CACHE_KEY,
            () => this.slaConfigRepo.find({
                order: { resolutionTimeMinutes: 'DESC' },
            }),
            SlaConfigService.CACHE_TTL,
        );
    }

    async update(id: string, body: SlaConfigChanges, userId?: string) {
        const changes: Partial<SlaConfig> = {};
        if (body.resolutionTimeMinutes !== undefined) changes.resolutionTimeMinutes = body.resolutionTimeMinutes;
        // The first-response target was dropped here before, so edits to it never saved.
        if (body.responseTimeMinutes !== undefined) changes.responseTimeMinutes = body.responseTimeMinutes;
        if (typeof body.businessHoursOnly === 'boolean') changes.businessHoursOnly = body.businessHoursOnly;
        if (Object.keys(changes).length) await this.slaConfigRepo.update(id, changes);

        if (userId) {
            this.auditService.logAsync({
                userId,
                action: AuditAction.SLA_CONFIG_CHANGE,
                entityType: 'SlaConfig',
                entityId: id,
                description: `Updated SLA Config`,
                newValue: changes,
            });
        }

        await this.cacheService.delAsync(SlaConfigService.CACHE_KEY).catch(() => undefined);
        return this.slaConfigRepo.findOne({ where: { id } });
    }

    async create(body: NewSlaConfig, userId?: string): Promise<SlaConfig> {
        const priority = body.priority.trim().toUpperCase();
        if (await this.slaConfigRepo.findOne({ where: { priority } })) {
            throw new BadRequestException('SLA Configuration for this priority already exists');
        }
        // Fields left out get the column defaults.
        const saved = await this.slaConfigRepo.save(this.slaConfigRepo.create({
            priority,
            resolutionTimeMinutes: body.resolutionTimeMinutes,
            responseTimeMinutes: body.responseTimeMinutes,
            businessHoursOnly: body.businessHoursOnly,
        }));

        if (userId) {
            this.auditService.logAsync({
                userId,
                action: AuditAction.SLA_CONFIG_CHANGE,
                entityType: 'SlaConfig',
                entityId: saved.id,
                description: `Created SLA Config ${priority}`,
                newValue: { ...body, priority },
            });
        }

        await this.cacheService.delAsync(SlaConfigService.CACHE_KEY).catch(() => undefined);
        return saved;
    }

    async remove(id: string, userId?: string): Promise<void> {
        await this.slaConfigRepo.delete(id);

        if (userId) {
            this.auditService.logAsync({
                userId,
                action: AuditAction.SLA_CONFIG_CHANGE,
                entityType: 'SlaConfig',
                entityId: id,
                description: `Deleted SLA Config`,
            });
        }

        await this.cacheService.delAsync(SlaConfigService.CACHE_KEY).catch(() => undefined);
    }

    async resetDefaults(userId?: string) {
        await this.slaConfigRepo.clear();
        await this.slaConfigRepo.save(DEFAULT_SLA_CONFIGS.map((cfg) => ({ ...cfg })));

        if (userId) {
            this.auditService.logAsync({
                userId,
                action: AuditAction.SLA_CONFIG_CHANGE,
                entityType: 'SlaConfig',
                entityId: 'ALL',
                description: `Reset SLA configs to defaults`,
            });
        }

        await this.cacheService.delAsync(SlaConfigService.CACHE_KEY).catch(() => undefined);
    }
}
