import { NotInEformFlowGuard } from './ticket-link/not-in-eform-flow.guard';
import { Module, forwardRef } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotificationModule } from '../notifications/notification.module';
import { SettingsModule } from '../settings/settings.module';
import { User } from '../users/entities/user.entity';
import { SiteHandlingModule } from '../sites/handling-site.module';
import { Site } from '../sites/entities/site.entity';
import { EFormRequest, EFormApproval, EFormSignature, EFormCredential, EFormSignedUpload } from './entities';
import { SlaConfigModule } from '../sla-config/sla-config.module';
import { EFormRequestService } from './eform-request.service';
import { EFormCredentialService } from './eform-credential.service';
import { EFormPdfService } from './eform-pdf.service';
import { EFormRequestController } from './eform-request.controller';
import { EFormDocumentController } from './eform-document.controller';
import { EFormDocumentService } from './eform-document.service';
import { EFormGmService } from './eform-gm.service';
import { EFormNotificationListener } from './listeners/eform-notification.listener';
import { EFormExpirationReminderCron } from './listeners/eform-expiration-reminder.cron';
import { AuditModule } from '../audit/audit.module';

import { SynologyModule } from '../synology/synology.module';
import { SynologyNasBrowseService } from './synology-nas-browse.service';
import { Ticket } from '../ticketing/entities/ticket.entity';
import { TicketingModule } from '../ticketing/ticketing.module';
import { TicketEFormController } from './ticket-link/ticket-eform.controller';
import { TicketEFormService } from './ticket-link/ticket-eform.service';
import { TicketEFormLinkService } from './ticket-link/ticket-eform-link.service';
import { TicketEFormSyncListener } from './ticket-link/ticket-eform-sync.listener';
import { EFormFlowMembership } from './ticket-link/eform-flow-membership.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      EFormRequest,
      EFormApproval,
      EFormSignature,
      EFormCredential,
      EFormSignedUpload,
      User,
      Site,
      Ticket,
    ]),
    NotificationModule,
    SettingsModule,
    AuditModule,
    ConfigModule,
    SiteHandlingModule,
    SynologyModule,
    SlaConfigModule,
    forwardRef(() => TicketingModule),
  ],
  controllers: [EFormRequestController, EFormDocumentController, TicketEFormController],
  providers: [
    EFormRequestService, 
    EFormCredentialService, 
    EFormPdfService,
    EFormDocumentService,
    EFormGmService,
    SynologyNasBrowseService,
    EFormNotificationListener,
    EFormExpirationReminderCron,
    // Access proposed from IT support tickets, mirrored back onto the ticket.
    TicketEFormService,
    TicketEFormLinkService,
    TicketEFormSyncListener,
    EFormFlowMembership,
    NotInEformFlowGuard,
  ],
  exports: [EFormRequestService, EFormGmService, EFormPdfService, SynologyNasBrowseService, EFormCredentialService],
})
export class EFormRequestModule {}
