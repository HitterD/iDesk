import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EFormRequestModule } from '../eform-request/eform-request.module';
import { HardwareRequestModule } from '../hardware-request/hardware-request.module';
import { TicketingModule } from '../ticketing/ticketing.module';
import { EFormRequest } from '../eform-request/entities/eform-request.entity';
import { EFormSignedUpload } from '../eform-request/entities/eform-signed-upload.entity';
import { User } from '../users/entities/user.entity';
import { RequestDocumentRevision } from './entities/request-document-revision.entity';
import { NasSubmitJob } from './entities/nas-submit-job.entity';
import { RequestFlow } from './entities/request-flow.entity';
import { RequestFlowController } from './presentation/request-flow.controller';
import { ApproverDirectoryService } from './services/approver-directory.service';
import { EformSignedUploadService } from './services/eform-signed-upload.service';
import { FinalDocumentService } from './services/final-document.service';
import { NasDraftService } from './services/nas-draft.service';
import { NasSubmitJobService } from './services/nas-submit-job.service';
import { RequestDocumentService } from './services/request-document.service';
import { RequestFlowNotifier } from './services/request-flow-notifier';
import { RequestFlowQueryService } from './services/request-flow-query.service';
import { RequestFlowReader } from './services/request-flow-reader';
import { RequestFlowReviewService } from './services/request-flow-review.service';
import { RequestFlowStepper } from './services/request-flow-stepper';
import { RequestFlowService } from './services/request-flow.service';
import { RequestDetailsEditService } from './services/request-details-edit.service';
import { RequestItemsService } from './services/request-items.service';
import { RequestInstallFlowService } from './services/request-install-flow.service';
import { RequestProcurementFlowService } from './services/request-procurement-flow.service';
import { RequestConfirmFlowService } from './services/request-confirm-flow.service';
import { RequestDocumentNumberService } from './services/request-document-number.service';
import { RequestDocumentRepairService } from './services/request-document-repair.service';
import { RequestFlowFinalizer } from './services/request-flow-finalizer';
import { RequestFulfillFlowService } from './services/request-fulfill-flow.service';
import { DevicesAccessService } from './services/devices-access.service';
import { RequestFlowLegacyService } from './services/request-flow-legacy.service';
import { NotificationModule } from '../notifications/notification.module';
import { UsersModule } from '../users/users.module';

@Module({
    imports: [
        TypeOrmModule.forFeature([RequestFlow, NasSubmitJob, RequestDocumentRevision, User, EFormRequest, EFormSignedUpload]),
        forwardRef(() => TicketingModule),
        HardwareRequestModule,
        EFormRequestModule,
        NotificationModule,
        UsersModule,
    ],
    controllers: [RequestFlowController],
    providers: [
        RequestFlowService, RequestFlowReviewService, RequestFlowReader, RequestFlowQueryService, RequestFlowStepper, RequestFlowNotifier, RequestDocumentService, FinalDocumentService,
        RequestItemsService, RequestDetailsEditService, RequestProcurementFlowService, RequestInstallFlowService,
        RequestFulfillFlowService, RequestConfirmFlowService, RequestDocumentNumberService, RequestDocumentRepairService, RequestFlowFinalizer, DevicesAccessService, RequestFlowLegacyService, EformSignedUploadService, ApproverDirectoryService, NasDraftService, NasSubmitJobService,
    ],
})
export class RequestFlowModule {}
