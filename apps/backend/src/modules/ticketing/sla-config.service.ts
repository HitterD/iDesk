import { Injectable, OnModuleInit, BadRequestException, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SlaConfig } from './entities/sla-config.entity';
import { DEFAULT_SLA_CONFIGS, SLA_CONFIG_CACHE_KEY } from '../sla-config/sla-defaults';
import { CacheService } from '../../shared/core/cache/cache.service';

@Injectable()
export class SlaConfigService implements OnModuleInit {
    constructor(
        @InjectRepository(SlaConfig)
        private readonly slaConfigRepo: Repository<SlaConfig>,
        @Optional()
        private readonly cacheService?: CacheService,
    ) { }

    private readonly logger = new Logger(SlaConfigService.name);

    private async invalidateCache(): Promise<void> {
        await this.cacheService?.delAsync(SLA_CONFIG_CACHE_KEY).catch(() => undefined);
    }

    async onModuleInit() {
        await this.seedDefaults();
    }

    async seedDefaults() {
        const count = await this.slaConfigRepo.count();
        if (count === 0) {
            await this.slaConfigRepo.save(DEFAULT_SLA_CONFIGS.map((cfg) => ({ ...cfg })));
            await this.invalidateCache();
            this.logger.log('Seeded default SLA configurations');
        }
    }

    async findAll(): Promise<SlaConfig[]> {
        // Custom priority order
        const priorityOrder = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
        const configs = await this.slaConfigRepo.find();
        return configs.sort((a, b) => {
            const aIndex = priorityOrder.indexOf(a.priority);
            const bIndex = priorityOrder.indexOf(b.priority);
            const rankA = aIndex === -1 ? 99 : aIndex;
            const rankB = bIndex === -1 ? 99 : bIndex;
            return rankA - rankB;
        });
    }

    async findByPriority(priority: string): Promise<SlaConfig | null> {
        return this.slaConfigRepo.findOne({ where: { priority } });
    }

    async update(id: string, data: { resolutionTimeMinutes?: number; responseTimeMinutes?: number; businessHoursOnly?: boolean }): Promise<SlaConfig> {
        const updateData: any = {};
        if (data.resolutionTimeMinutes !== undefined) {
            updateData.resolutionTimeMinutes = data.resolutionTimeMinutes;
        }
        if (data.responseTimeMinutes !== undefined) {
            updateData.responseTimeMinutes = data.responseTimeMinutes;
        }
        if (typeof data.businessHoursOnly === 'boolean') {
            updateData.businessHoursOnly = data.businessHoursOnly;
        }
        await this.slaConfigRepo.update(id, updateData);
        await this.invalidateCache();
        const config = await this.slaConfigRepo.findOne({ where: { id } });
        if (!config) throw new Error('SLA Config not found');
        return config;
    }

    async create(priority: string, resolutionTimeMinutes: number, responseTimeMinutes?: number, businessHoursOnly = true): Promise<SlaConfig> {
        const existing = await this.slaConfigRepo.findOne({ where: { priority: priority.toUpperCase() } });
        if (existing) {
            throw new BadRequestException('SLA Configuration for this priority already exists');
        }
        const config = this.slaConfigRepo.create({ 
            priority: priority.toUpperCase(), 
            resolutionTimeMinutes,
            responseTimeMinutes: responseTimeMinutes || 60,
            businessHoursOnly,
        });
        const saved = await this.slaConfigRepo.save(config);
        await this.invalidateCache();
        return saved;
    }

    async resetToDefaults(): Promise<SlaConfig[]> {
        // Delete all existing configs
        await this.slaConfigRepo.clear();
        // Create defaults
        await this.slaConfigRepo.save(DEFAULT_SLA_CONFIGS.map((cfg) => ({ ...cfg })));
        await this.invalidateCache();
        return this.findAll();
    }

    async delete(id: string): Promise<void> {
        await this.slaConfigRepo.delete(id);
        await this.invalidateCache();
    }
}
