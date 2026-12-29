import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { Ticket } from '../ticketing/entities/ticket.entity';
import { User } from '../users/entities/user.entity';
import { AgentRating } from '../ticketing/entities/agent-rating.entity';
import { ReportOverviewService } from './overview/report-overview.service';
import { ReportWorkbookService } from './excel/report-workbook.service';

// Report Generators
import { AgentPerformanceReport } from './generators/agent-performance.report';
import { TicketVolumeReport } from './generators/ticket-volume.report';
import { PDFGeneratorService } from './generators/pdf-generator.service';
import { ManagerReportExcelBuilder } from './generators/manager-report-excel.builder';
import { ScheduledReportsService } from './generators/scheduled-reports.service';
import { AuditModule } from '../audit/audit.module';
import { SlaConfigModule } from '../sla-config/sla-config.module';
import { SystemSettings } from '../settings/entities/system-settings.entity';
import { ReportSignoffService } from './services/report-signoff.service';

// Scheduled Reports (NEW)
import { ScheduledReportConfig } from './entities/scheduled-report-config.entity';
import { ScheduledReportExecution } from './entities/scheduled-report-execution.entity';
import { ScheduledReportsController } from './presentation/scheduled-reports.controller';
import { ScheduledReportsCrudService } from './services/scheduled-reports-crud.service';
import { DynamicScheduledReportsService } from './generators/dynamic-scheduled-reports.service';
import { ScheduledRunSettlementService } from './services/scheduled-run-settlement.service';

@Module({
    imports: [
        TypeOrmModule.forFeature([
            Ticket,
            User,
            AgentRating,
            SystemSettings,
            // Scheduled reports entities
            ScheduledReportConfig,
            ScheduledReportExecution,
        ]),
        AuditModule,
        SlaConfigModule,
    ],
    controllers: [
        ReportsController,
        // Scheduled reports controller (ADMIN/MANAGER via @PageAccess('reports'))
        ScheduledReportsController,
    ],
    providers: [
        ReportsService,
        ReportOverviewService,
        ReportWorkbookService,
        AgentPerformanceReport,
        TicketVolumeReport,
        PDFGeneratorService,
        ReportSignoffService,
        ManagerReportExcelBuilder,
        ScheduledReportsService,

        // Scheduled reports providers
        ScheduledReportsCrudService,
        DynamicScheduledReportsService,
        ScheduledRunSettlementService,
    ],
    exports: [
        ReportsService,
        PDFGeneratorService,
        ManagerReportExcelBuilder,
        // Export scheduled services if other modules need direct access (not required for MVP)
        ScheduledReportsCrudService,
        DynamicScheduledReportsService,
    ],
})
export class ReportsModule { }
