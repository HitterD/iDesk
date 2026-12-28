import { ConfigModule } from '@nestjs/config';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { HardwareAsset } from '../src/modules/hardware-request/domain/entities/hardware-asset.entity';
import { HardwareCatalog } from '../src/modules/hardware-request/domain/entities/hardware-catalog.entity';
import { HardwareRequest } from '../src/modules/hardware-request/domain/entities/hardware-request.entity';
import { HardwareRequestActivity } from '../src/modules/hardware-request/domain/entities/hardware-request-activity.entity';
import { HardwareRequestComment } from '../src/modules/hardware-request/domain/entities/hardware-request-comment.entity';
import { HardwareRequestItem } from '../src/modules/hardware-request/domain/entities/hardware-request-item.entity';
import { InstallationSchedule } from '../src/modules/hardware-request/domain/entities/installation-schedule.entity';
import { InstallationScheduleItem } from '../src/modules/hardware-request/domain/entities/installation-schedule-item.entity';
import { DeliveryTrackingService } from '../src/modules/hardware-request/services/delivery-tracking.service';
import { HardwareActivityService } from '../src/modules/hardware-request/services/hardware-activity.service';
import { HardwareAssetService } from '../src/modules/hardware-request/services/hardware-asset.service';
import { HardwareCatalogService } from '../src/modules/hardware-request/services/hardware-catalog.service';
import { HardwareCommentService } from '../src/modules/hardware-request/services/hardware-comment.service';
import { HardwareRequestCommandService } from '../src/modules/hardware-request/services/hardware-request-command.service';
import { HardwareRequestQueryService } from '../src/modules/hardware-request/services/hardware-request-query.service';
import { InstallationScheduleService } from '../src/modules/hardware-request/services/installation-schedule.service';
import { MutualSchedulingService } from '../src/modules/hardware-request/services/mutual-scheduling.service';
import { ProcurementDecisionService } from '../src/modules/hardware-request/services/procurement-decision.service';
import { RequestNumberService } from '../src/modules/hardware-request/services/request-number.service';
import { SiteHandlingModule } from '../src/modules/sites/handling-site.module';
import { Site } from '../src/modules/sites/entities/site.entity';
import { User } from '../src/modules/users/entities/user.entity';
import { AppCacheModule } from '../src/shared/core/cache/cache.module';
import { isolatedPostgres } from './isolated-postgres';

/**
 * The hardware request services on a real Postgres. HardwareRequestModule itself also pulls in auth, notifications,
 * ticketing and their queues, so only the services the lifecycle specs drive are wired here.
 */
export async function createHardwareTestApp() {
    const database = isolatedPostgres('hardware');
    const app = await Test.createTestingModule({
        imports: [
            ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
            EventEmitterModule.forRoot(),
            AppCacheModule,
            TypeOrmModule.forRoot(database.options),
            TypeOrmModule.forFeature([
                HardwareCatalog, HardwareRequest, HardwareRequestItem, HardwareRequestActivity,
                HardwareRequestComment, InstallationSchedule, InstallationScheduleItem, HardwareAsset,
            ]),
            SiteHandlingModule,
        ],
        providers: [
            HardwareCatalogService, RequestNumberService, HardwareRequestCommandService, HardwareRequestQueryService,
            HardwareCommentService, HardwareActivityService, InstallationScheduleService, HardwareAssetService,
            ProcurementDecisionService, DeliveryTrackingService, MutualSchedulingService,
        ],
    }).compile();
    await app.init();

    const ds = app.get(DataSource);
    await database.create(ds);
    const site = await ds.getRepository(Site).save({ code: 'TEST', name: 'Test Site' });
    const newUser = async (fullName: string): Promise<string> =>
        (await ds.getRepository(User).save({ email: `${fullName.replace(' ', '-')}@test`, fullName })).id;

    return {
        app,
        siteId: site.id,
        newUser,
        async close(): Promise<void> {
            await database.drop(ds);
            await app.close();
        },
    };
}
