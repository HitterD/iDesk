import {
    Body, Controller, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Put, Query, Request, Res, UploadedFile, UploadedFiles, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { JwtAuthGuard } from '../../auth/infrastructure/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../../auth/application/auth-user.types';
import { Roles } from '../../../shared/core/decorators/roles.decorator';
import { RolesGuard } from '../../../shared/core/guards/roles.guard';
import { createStorage, FILE_SIZE_LIMITS } from '../../../shared/core/config/upload.config';
import { UserRole } from '../../users/enums/user-role.enum';
import { REQUEST_PROCESSOR_ROLES } from '../domain/request-roles';
import { ApproveDto } from '../dto/approve.dto';
import { ArrivalsDto } from '../dto/arrivals.dto';
import { ConfirmDto } from '../dto/confirm.dto';
import { DocumentNumberDto } from '../dto/document-number.dto';
import { FulfillDto } from '../dto/fulfill.dto';
import { CreateEformTicketDto } from '../dto/create-eform-ticket.dto';
import { CreateHardwareTicketDto } from '../dto/create-hardware-ticket.dto';
import { EditItemsDto } from '../dto/edit-items.dto';
import { EditEformDetailsDto, EditHardwareDetailsDto } from '../dto/edit-details.dto';
import { InstallDoneDto } from '../dto/install-done.dto';
import { PaperSignDto } from '../dto/paper-sign.dto';
import { SignedFormFromChatDto } from '../dto/signed-form-from-chat.dto';
import { ApproverDirectoryService } from '../services/approver-directory.service';
import { contentDisposition } from '../../eform-request/eform-document-file-name';
import { PreviewEformPdfDto } from '../dto/preview-eform-pdf.dto';
import { PreviewFinalDocumentDto } from '../dto/preview-final-document.dto';
import { ProcureDto } from '../dto/procure.dto';
import { RejectDto } from '../dto/reject.dto';
import { RepairDocumentDto } from '../dto/repair-document.dto';
import { ReviewDto } from '../dto/review.dto';
import { ReviseSignedFormDto } from '../dto/revise-signed-form.dto';
import { SubmitNasDraftDto } from '../dto/submit-nas-draft.dto';
import { GM_APPROVAL_UPLOAD_DIR } from '../../eform-request/eform-document.service';
import {
    EformSignedUploadService,
    SIGNED_FORM_MAX_BYTES,
    SIGNED_FORM_MAX_FILES,
    signedFormFileFilter,
} from '../services/eform-signed-upload.service';
import { ACCESS_GROUPS, type AccessGroup } from '../domain/access-groups';
import { signerPolicyOf, unknownFieldsOf, type SignerPolicy } from '../domain/signer-policy';
import { RequestFlowLegacyService, type LegacyKind } from '../services/request-flow-legacy.service';
import { DevicesAccessService } from '../services/devices-access.service';
import { RequestFlowQueryService, type RequestFlowView } from '../services/request-flow-query.service';
import { FinalDocumentService } from '../services/final-document.service';
import { NasDraftService } from '../services/nas-draft.service';
import { RequestDocumentService } from '../services/request-document.service';
import { RequestItemsService } from '../services/request-items.service';
import { RequestInstallFlowService } from '../services/request-install-flow.service';
import { RequestDetailsEditService } from '../services/request-details-edit.service';
import { RequestConfirmFlowService } from '../services/request-confirm-flow.service';
import { RequestDocumentNumberService } from '../services/request-document-number.service';
import { RequestDocumentRepairService } from '../services/request-document-repair.service';
import { RequestFulfillFlowService } from '../services/request-fulfill-flow.service';
import { RequestProcurementFlowService } from '../services/request-procurement-flow.service';
import { FlowActor, REQUEST_SCANS_DIR, scanFileFilter, RequestFlowReviewService } from '../services/request-flow-review.service';
import { CreatedRequestTicket, RequestFlowService } from '../services/request-flow.service';

/** Every signed-in role may file a request; the site comes from the token, never the body. */
const REQUESTER_ROLES = Object.values(UserRole);

const SCAN_UPLOAD = {
    storage: createStorage(`./uploads/${REQUEST_SCANS_DIR}`),
    fileFilter: scanFileFilter,
    limits: { fileSize: FILE_SIZE_LIMITS.DOCUMENT },
};

const SIGNED_FORM_UPLOAD = {
    storage: createStorage(`./uploads/${GM_APPROVAL_UPLOAD_DIR}`),
    fileFilter: signedFormFileFilter,
    limits: { fileSize: SIGNED_FORM_MAX_BYTES, files: SIGNED_FORM_MAX_FILES },
};

/** Also listed in the CORS `exposedHeaders` of main.ts. */
const DOCUMENT_FORM_HEADER = 'X-Document-Form';
const TWO_PAGE_REASON_HEADER = 'X-Two-Page-Reason';
const APPROVER_TRUNCATED_HEADER = 'X-Approver-Truncated';

const actorOf = (req: { user: AuthenticatedUser }): FlowActor => ({
    userId: req.user.userId, role: req.user.role, siteId: req.user.siteId ?? null, fullName: req.user.fullName,
});

@ApiTags('Request Flow')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('request-flow')
export class RequestFlowController {
    constructor(
        private readonly flows: RequestFlowService,
        private readonly reviews: RequestFlowReviewService,
        private readonly documents: RequestDocumentService,
        private readonly queries: RequestFlowQueryService,
        private readonly items: RequestItemsService,
        private readonly procurement: RequestProcurementFlowService,
        private readonly installs: RequestInstallFlowService,
        private readonly fulfilments: RequestFulfillFlowService,
        private readonly confirmations: RequestConfirmFlowService,
        private readonly numbers: RequestDocumentNumberService,
        private readonly center: DevicesAccessService,
        private readonly legacy: RequestFlowLegacyService,
        private readonly details: RequestDetailsEditService,
        private readonly signedUploads: EformSignedUploadService,
        private readonly approverDirectory: ApproverDirectoryService,
        private readonly finals: FinalDocumentService,
        private readonly repairs: RequestDocumentRepairService,
        private readonly nasDrafts: NasDraftService,
    ) {}

    @Post('hardware')
    @Roles(...REQUESTER_ROLES)
    @ApiOperation({ summary: 'Create a Hardware Request ticket from the unified form' })
    createHardware(@Request() req: any, @Body() dto: CreateHardwareTicketDto): Promise<CreatedRequestTicket> {
        return this.flows.createHardware(req.user, dto, req);
    }

    @Post('eform')
    @Roles(...REQUESTER_ROLES)
    @ApiOperation({ summary: 'Create an E-Form Request ticket from the unified form' })
    createEform(@Request() req: any, @Body() dto: CreateEformTicketDto): Promise<CreatedRequestTicket> {
        return this.flows.createEform(req.user, dto, req);
    }

    @Get('eform/approver-options')
    @Throttle({ default: { limit: 60, ttl: 60_000 } })
    @Roles(...REQUESTER_ROLES)
    @ApiOperation({ summary: 'Active employees I may name as signer on an E-Form (own site ranked first, never me)' })
    async approverOptions(
        @Request() req: { user: AuthenticatedUser },
        @Query('q') q: string | undefined,
        @Query('requesterId') requesterId: string | undefined,
        @Res({ passthrough: true }) res: Response,
    ) {
        const { items, truncated } = await this.approverDirectory.searchForRequester(req.user, q?.slice(0, 80), requesterId);
        res.setHeader(APPROVER_TRUNCATED_HEADER, String(truncated));
        return items;
    }

    @Get('eform/signer-policy')
    @Roles(...REQUESTER_ROLES)
    @ApiOperation({ summary: 'Which signers my own E-Form (or target user for Admin/OPS) has to name, from server level' })
    signerPolicy(
        @Request() req: { user: AuthenticatedUser },
        @Query('requesterId') requesterId?: string,
    ) {
        return this.flows.signerPolicy(req.user, requesterId);
    }

    @Get('eform/signer-policy/preview')
    @Roles(UserRole.ADMIN)
    @ApiOperation({ summary: 'What "Otomatis" means for an account with this job title, for the Edit User screen' })
    signerPolicyPreview(@Query('jobTitle') jobTitle?: string, @Query('hasNik') hasNik?: string): { policy: SignerPolicy; unknownFields: string[] } {
        const title = String(jobTitle ?? '').slice(0, 255);
        return { policy: signerPolicyOf({ employeeId: hasNik === 'true' ? 'NIK' : null, jobTitle: title }), unknownFields: unknownFieldsOf(title) };
    }

    @Post('eform/preview-pdf')
    @HttpCode(200)
    @Throttle({ default: { limit: 30, ttl: 60_000 } })
    @Roles(...REQUESTER_ROLES)
    @ApiOperation({ summary: 'Render a draft E-Form PDF preview before submission' })
    async previewEformPdf(@Request() req: { user: AuthenticatedUser }, @Body() dto: PreviewEformPdfDto, @Res() res: Response) {
        const { buffer, fileName } = await this.signedUploads.previewDraftPdf(req.user, dto);
        res.set({
            'Content-Type': 'application/pdf',
            'Content-Disposition': contentDisposition('inline', fileName),
            'Content-Length': buffer.length.toString(),
            'Cache-Control': 'private, no-store',
        });
        res.end(buffer);
    }

    // Every signed-in role passes the guard; the service decides (requester, the flow's approvers, IT and their site).
    // Static routes first: `:ticketId` would otherwise swallow them.
    // Every signed-in role passes the guard; only the approvers named on a flow get rows.
    @Get('approvals')
    @Roles(...REQUESTER_ROLES)
    @ApiOperation({ summary: 'Request tickets waiting for my signature' })
    approvals(@Request() req: { user: AuthenticatedUser }) {
        return this.center.approvals(actorOf(req));
    }

    @Get('approvals/history')
    @Roles(...REQUESTER_ROLES)
    @ApiOperation({ summary: 'Request tickets I already signed' })
    approvalHistory(@Request() req: { user: AuthenticatedUser }) {
        return this.center.approvalHistory(actorOf(req));
    }

    // Old page links (emails, notifications) carry the old request id: find the ticket that replaced it.
    @Get('by-legacy/:kind/:id')
    @Roles(...REQUESTER_ROLES)
    @ApiOperation({ summary: 'The ticket behind an old hardware request / e-form id (kind = hardware | eform)' })
    byLegacy(@Request() req: { user: AuthenticatedUser }, @Param('kind') kind: LegacyKind, @Param('id') id: string) {
        return this.legacy.ticketOf({ userId: req.user.userId, role: req.user.role, siteId: req.user.siteId ?? null }, kind, id);
    }

    // Every signed-in role: the service only ever returns the caller's own accesses.
    @Get('my-access')
    @Roles(...REQUESTER_ROLES)
    @ApiOperation({ summary: 'My active accesses (the "Akses aktif" cards): end date, days left, renewable' })
    myAccess(@Request() req: { user: AuthenticatedUser }) {
        return this.center.myAccess(actorOf(req));
    }

    @Get('center/schedule')
    @Roles(...REQUEST_PROCESSOR_ROLES)
    @ApiOperation({ summary: 'Installations of one week and the technician load (weekStart = YYYY-MM-DD)' })
    centerSchedule(@Request() req: { user: AuthenticatedUser }, @Query('weekStart') weekStart: string) {
        return this.center.schedule(actorOf(req), weekStart);
    }

    @Get('center/access')
    @Roles(...REQUEST_PROCESSOR_ROLES)
    @ApiOperation({ summary: 'Access validity: soon | expired | active | permanent' })
    centerAccess(@Request() req: { user: AuthenticatedUser }, @Query('group') group?: string) {
        const wanted: AccessGroup = ACCESS_GROUPS.includes(group as AccessGroup) ? (group as AccessGroup) : 'soon';
        return this.center.access(actorOf(req), wanted);
    }

    @Get('center/summary')
    @Roles(...REQUEST_PROCESSOR_ROLES)
    @ApiOperation({ summary: 'Hardware requests by position' })
    centerSummary(@Request() req: { user: AuthenticatedUser }) {
        return this.center.summary(actorOf(req));
    }

    @Post('center/access/:eformId/remind')
    @HttpCode(200)
    @Roles(...REQUEST_PROCESSOR_ROLES)
    @ApiOperation({ summary: 'Remind the requester that their access is about to end' })
    centerRemind(@Request() req: { user: AuthenticatedUser }, @Param('eformId', ParseUUIDPipe) eformId: string) {
        return this.center.remind(actorOf(req), eformId);
    }

    @Post('center/access/:eformId/revoke')
    @HttpCode(200)
    @Roles(...REQUEST_PROCESSOR_ROLES)
    @ApiOperation({ summary: 'File an IT Support ticket to revoke an expired access' })
    centerRevoke(@Request() req: { user: AuthenticatedUser }, @Param('eformId', ParseUUIDPipe) eformId: string) {
        return this.center.revoke(actorOf(req), eformId);
    }

    @Get(':ticketId/approver-options')
    @Throttle({ default: { limit: 60, ttl: 60_000 } })
    @Roles(...REQUEST_PROCESSOR_ROLES)
    @ApiOperation({ summary: 'Approvers IT may pick when reviewing this ticket (E-Form: all sites, ticket site first; Hardware: ticket site only)' })
    async ticketApproverOptions(
        @Request() req: { user: AuthenticatedUser },
        @Param('ticketId', ParseUUIDPipe) ticketId: string,
        @Query('q') q: string | undefined,
        @Res({ passthrough: true }) res: Response,
    ) {
        const { items, truncated } = await this.approverDirectory.searchForTicket({ role: req.user.role, siteId: req.user.siteId ?? null }, ticketId, q?.slice(0, 80));
        res.setHeader(APPROVER_TRUNCATED_HEADER, String(truncated));
        return items;
    }

    @Get(':ticketId')
    @Roles(...REQUESTER_ROLES)
    @ApiOperation({ summary: 'Where a request ticket stands: phase, route, revisions and the hardware / e-form summary' })
    view(@Request() req: { user: AuthenticatedUser }, @Param('ticketId', ParseUUIDPipe) ticketId: string): Promise<RequestFlowView> {
        return this.queries.view({ userId: req.user.userId, role: req.user.role, siteId: req.user.siteId ?? null }, ticketId);
    }

    @Post(':ticketId/review')
    @HttpCode(200)
    @Roles(...REQUEST_PROCESSOR_ROLES)
    @ApiOperation({ summary: 'IT picks the approval route (and hardware source) of a request in review' })
    review(@Request() req: { user: AuthenticatedUser }, @Param('ticketId', ParseUUIDPipe) ticketId: string, @Body() dto: ReviewDto) {
        return this.reviews.review(actorOf(req), ticketId, dto);
    }

    // No @Roles: only the approver the flow is waiting for may decide; the service checks.
    @Post(':ticketId/decision')
    @HttpCode(200)
    @Roles(...REQUESTER_ROLES)
    @ApiOperation({ summary: 'The current approver approves, returns to IT or rejects' })
    decide(@Request() req: any, @Param('ticketId', ParseUUIDPipe) ticketId: string, @Body() dto: ApproveDto) {
        return this.reviews.decide(actorOf(req), ticketId, dto, req);
    }

    @Post(':ticketId/remind')
    @HttpCode(200)
    @Roles(...REQUEST_PROCESSOR_ROLES)
    @ApiOperation({ summary: 'IT reminds the current approver (once per hour)' })
    remind(@Request() req: { user: AuthenticatedUser }, @Param('ticketId', ParseUUIDPipe) ticketId: string) {
        return this.reviews.remind(actorOf(req), ticketId);
    }

    @Post(':ticketId/reject')
    @HttpCode(200)
    @Roles(...REQUEST_PROCESSOR_ROLES)
    @ApiOperation({ summary: 'IT refuses a request that is still in review, with a reason' })
    rejectByIt(@Request() req: { user: AuthenticatedUser }, @Param('ticketId', ParseUUIDPipe) ticketId: string, @Body() dto: RejectDto) {
        return this.reviews.rejectByIt(actorOf(req), ticketId, dto.reason);
    }

    // Every signed-in role passes the guard; the service allows the requester (early phases) or IT of the site.
    @Post(':ticketId/cancel')
    @HttpCode(200)
    @Roles(...REQUESTER_ROLES)
    @ApiOperation({ summary: 'Withdraw a request: the requester while in review or approval, IT before the install' })
    cancel(@Request() req: { user: AuthenticatedUser }, @Param('ticketId', ParseUUIDPipe) ticketId: string) {
        return this.reviews.cancel(actorOf(req), ticketId);
    }

    @Put(':ticketId/items')
    @Roles(...REQUEST_PROCESSOR_ROLES)
    @ApiOperation({ summary: 'IT edits the items of a hardware request (swap, add, remove units) with a reason' })
    editItems(@Request() req: { user: AuthenticatedUser }, @Param('ticketId', ParseUUIDPipe) ticketId: string, @Body() dto: EditItemsDto) {
        return this.items.edit(actorOf(req), ticketId, dto);
    }

    // The requester or IT of the site (checked in the service), any time before the final step (owner decision 22-C).
    @Put(':ticketId/details/hardware')
    @Roles(...REQUESTER_ROLES)
    @ApiOperation({ summary: 'Edit every field of a hardware request after filing; signed approvals are voided and asked again' })
    editHardwareDetails(@Request() req: { user: AuthenticatedUser }, @Param('ticketId', ParseUUIDPipe) ticketId: string, @Body() dto: EditHardwareDetailsDto) {
        return this.details.editHardware(actorOf(req), ticketId, dto);
    }

    @Put(':ticketId/details/eform')
    @Roles(...REQUESTER_ROLES)
    @ApiOperation({ summary: 'Edit every answer of an e-form after filing; signed approvals are voided and asked again' })
    editEformDetails(@Request() req: { user: AuthenticatedUser }, @Param('ticketId', ParseUUIDPipe) ticketId: string, @Body() dto: EditEformDetailsDto) {
        return this.details.editEform(actorOf(req), ticketId, dto);
    }

    @Post(':ticketId/procurement')
    @HttpCode(200)
    @Roles(...REQUEST_PROCESSOR_ROLES)
    @ApiOperation({ summary: 'IT records the purchase per item (vendor, cost, invoice) or drops items' })
    procure(@Request() req: { user: AuthenticatedUser }, @Param('ticketId', ParseUUIDPipe) ticketId: string, @Body() dto: ProcureDto) {
        return this.procurement.procure(actorOf(req), ticketId, dto);
    }

    @Post(':ticketId/arrivals')
    @HttpCode(200)
    @Roles(...REQUEST_PROCESSOR_ROLES)
    @ApiOperation({ summary: 'IT marks purchased items as arrived at the IT warehouse' })
    arrivals(@Request() req: { user: AuthenticatedUser }, @Param('ticketId', ParseUUIDPipe) ticketId: string, @Body() dto: ArrivalsDto) {
        return this.procurement.arrive(actorOf(req), ticketId, dto);
    }

    @Post(':ticketId/install-done')
    @HttpCode(200)
    @Roles(...REQUEST_PROCESSOR_ROLES)
    @ApiOperation({ summary: 'IT reports the installation: one asset code per unit and the technician signature' })
    installDone(@Request() req: any, @Param('ticketId', ParseUUIDPipe) ticketId: string, @Body() dto: InstallDoneDto) {
        return this.installs.installDone(actorOf(req), ticketId, dto, req);
    }

    @Post(':ticketId/nas-draft/submit')
    @HttpCode(200)
    @Roles(...REQUESTER_ROLES)
    @ApiOperation({ summary: 'Requester reviews, signs, and submits a delegated Synology NAS draft' })
    submitNasDraft(
        @Request() req: any,
        @Param('ticketId', ParseUUIDPipe) ticketId: string,
        @Body() dto: SubmitNasDraftDto,
    ) {
        return this.nasDrafts.submit(actorOf(req), ticketId, dto, req);
    }

    @Post(':ticketId/fulfill')
    @HttpCode(200)
    @Roles(...REQUEST_PROCESSOR_ROLES)
    @ApiOperation({ summary: 'IT gives the requested e-form access, with or without credentials, and signs' })
    fulfill(@Request() req: any, @Param('ticketId', ParseUUIDPipe) ticketId: string, @Body() dto: FulfillDto) {
        return this.fulfilments.fulfill(actorOf(req), ticketId, dto, req);
    }

    // Every signed-in role passes the guard; the service allows the requester, or IT of the site on their behalf.
    @Post(':ticketId/confirm')
    @HttpCode(200)
    @Roles(...REQUESTER_ROLES)
    @ApiOperation({ summary: 'The requester (or IT on their behalf) confirms the work, or reports an issue' })
    confirm(@Request() req: { user: AuthenticatedUser }, @Param('ticketId', ParseUUIDPipe) ticketId: string, @Body() dto: ConfirmDto) {
        return this.confirmations.confirm(actorOf(req), ticketId, dto);
    }

    // Every signed-in role passes the guard; the service allows only the requester and ICT of the site.
    @Get(':ticketId/credentials')
    @Roles(...REQUESTER_ROLES)
    @ApiOperation({ summary: 'The decrypted credentials of an e-form (requester or ICT); every read is audited' })
    credentials(@Request() req: { user: AuthenticatedUser }, @Param('ticketId', ParseUUIDPipe) ticketId: string) {
        return this.fulfilments.credentials(actorOf(req), ticketId);
    }

    @Patch(':ticketId/document-number')
    @Roles(...REQUEST_PROCESSOR_ROLES)
    @ApiOperation({ summary: 'IT edits the document number (e-form number or hardware request number)' })
    documentNumber(@Request() req: { user: AuthenticatedUser }, @Param('ticketId', ParseUUIDPipe) ticketId: string, @Body() dto: DocumentNumberDto) {
        return this.numbers.update(actorOf(req), ticketId, dto.value);
    }

    @Get(':ticketId/document.pdf')
    @Roles(...REQUESTER_ROLES)
    @ApiOperation({ summary: 'The request document (latest version, or ?v=N) with its QR' })
    async document(
        @Request() req: { user: AuthenticatedUser },
        @Param('ticketId', ParseUUIDPipe) ticketId: string,
        @Res() res: Response,
        @Query('v', new ParseIntPipe({ optional: true })) version?: number,
    ) {
        const viewer = { userId: req.user.userId, role: req.user.role, siteId: req.user.siteId ?? null };
        const { buffer, fileName } = await this.documents.renderPdf(viewer, ticketId, version);
        res.set({
            'Content-Type': 'application/pdf',
            'Content-Disposition': contentDisposition('attachment', fileName),
            'Content-Length': buffer.length.toString(),
            // The copy for the requester and ICT can carry a password.
            'Cache-Control': 'private, no-store',
        });
        res.end(buffer);
    }

    // The answer carries the password ICT is typing: only processors, never cached. What was made is told in two headers.
    @Post(':ticketId/final-document/preview')
    @HttpCode(200)
    @Throttle({ default: { limit: 60, ttl: 60_000 } })
    @Roles(...REQUEST_PROCESSOR_ROLES)
    @ApiOperation({ summary: 'ICT sees the final e-form document (printed on the signed scan, or two pages) before locking it' })
    async previewFinalDocument(
        @Request() req: { user: AuthenticatedUser },
        @Param('ticketId', ParseUUIDPipe) ticketId: string,
        @Body() dto: PreviewFinalDocumentDto,
        @Res() res: Response,
    ) {
        const { buffer, form, twoPageReason } = await this.finals.preview(actorOf(req), ticketId, dto);
        res.set({
            'Content-Type': 'application/pdf',
            'Content-Disposition': contentDisposition('inline', 'preview-dokumen-final.pdf'),
            'Content-Length': buffer.length.toString(),
            'Cache-Control': 'private, no-store',
            [DOCUMENT_FORM_HEADER]: form,
            ...(twoPageReason ? { [TWO_PAGE_REASON_HEADER]: twoPageReason } : {}),
        });
        res.end(buffer);
    }

    @Post(':ticketId/final-document/repair')
    @HttpCode(200)
    @Roles(...REQUEST_PROCESSOR_ROLES)
    @ApiOperation({ summary: 'ICT corrects a final e-form document (signed form or access data) with a reason, as a new version' })
    repairFinalDocument(@Request() req: any, @Param('ticketId', ParseUUIDPipe) ticketId: string, @Body() dto: RepairDocumentDto) {
        return this.repairs.repair(actorOf(req), ticketId, dto, req);
    }

    @Get(':ticketId/document/scan')
    @Roles(...REQUESTER_ROLES)
    @ApiOperation({ summary: 'The scan an imported paper-signature version came from (?v=N), shown inline' })
    async documentScan(
        @Request() req: { user: AuthenticatedUser },
        @Param('ticketId', ParseUUIDPipe) ticketId: string,
        @Query('v', ParseIntPipe) version: number,
        @Query('download') download: string | undefined,
        @Res() res: Response,
    ) {
        const viewer = { userId: req.user.userId, role: req.user.role, siteId: req.user.siteId ?? null };
        const file = await this.documents.scanFile(viewer, ticketId, version);
        res.set({
            'Content-Type': file.mimeType,
            'Content-Security-Policy': file.mimeType === 'application/pdf' ? "default-src 'none'" : "default-src 'none'; sandbox",
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'private, no-cache',
            'Content-Disposition': contentDisposition(download === 'true' ? 'attachment' : 'inline', file.fileName),
        });
        res.sendFile(file.path, (err) => {
            if (err && !res.headersSent) res.status(404).json({ statusCode: 404, message: 'Berkas scan tidak ditemukan' });
        });
    }

    @Post(':ticketId/paper-sign')
    @HttpCode(200)
    @Roles(...REQUEST_PROCESSOR_ROLES)
    @ApiConsumes('multipart/form-data')
    @ApiOperation({ summary: 'IT imports the scanned paper signature of the active step' })
    @UseInterceptors(FileInterceptor('file', SCAN_UPLOAD))
    // No ParseUUIDPipe: pipes run after multer stored the file; the service removes the file whenever it refuses.
    paperSign(
        @Request() req: { user: AuthenticatedUser },
        @Param('ticketId') ticketId: string,
        @UploadedFile() file: Express.Multer.File | undefined,
        @Body() dto: PaperSignDto,
    ) {
        return this.reviews.paperSign(actorOf(req), ticketId, file, dto);
    }

    @Post(':ticketId/signed-form')
    @HttpCode(200)
    @Roles(...REQUESTER_ROLES)
    @ApiConsumes('multipart/form-data')
    @ApiOperation({ summary: 'Upload 1-3 signed form files (PDF/JPG/PNG, max 10MB each), or pick one sent in the chat, as a new version' })
    @UseInterceptors(FilesInterceptor('files', SIGNED_FORM_MAX_FILES, SIGNED_FORM_UPLOAD))
    uploadSignedForm(
        @Request() req: { user: AuthenticatedUser },
        @Param('ticketId') ticketId: string,
        @UploadedFiles() files: Express.Multer.File[] | undefined,
        @Body() fromChat: SignedFormFromChatDto,
        @Query('initial') initial?: string,
        @Query('repair') repair?: string,
    ) {
        const chat = fromChat?.messageId || fromChat?.attachmentPath ? { messageId: fromChat.messageId, attachmentPath: fromChat.attachmentPath } : undefined;
        return this.signedUploads.upload(actorOf(req), ticketId, files, { initial: initial === 'true', repair: repair === 'true', chat });
    }

    @Post(':ticketId/signed-form/revise')
    @HttpCode(200)
    @Roles(...REQUEST_PROCESSOR_ROLES)
    @ApiOperation({ summary: 'ICT requests revision of the uploaded signed form with a reason' })
    reviseSignedForm(
        @Request() req: { user: AuthenticatedUser },
        @Param('ticketId', ParseUUIDPipe) ticketId: string,
        @Body() dto: ReviseSignedFormDto,
    ) {
        return this.signedUploads.revise(actorOf(req), ticketId, dto.reason);
    }

    @Post(':ticketId/signed-form/:uploadId/discard')
    @HttpCode(200)
    @Roles(...REQUEST_PROCESSOR_ROLES)
    @ApiOperation({ summary: 'ICT takes back a wrong file it stored on an older request that is signed in the app' })
    discardSignedForm(
        @Request() req: { user: AuthenticatedUser }, @Param('ticketId', ParseUUIDPipe) ticketId: string, @Param('uploadId', ParseUUIDPipe) uploadId: string,
    ) {
        return this.signedUploads.discard(actorOf(req), ticketId, uploadId);
    }

    @Get(':ticketId/signed-form/:uploadId/files/:fileId')
    @Roles(...REQUESTER_ROLES)
    @ApiOperation({ summary: 'Download or preview a file from a signed-form upload version' })
    async downloadSignedFormFile(
        @Request() req: { user: AuthenticatedUser },
        @Param('ticketId', ParseUUIDPipe) ticketId: string,
        @Param('uploadId', ParseUUIDPipe) uploadId: string,
        @Param('fileId', ParseUUIDPipe) fileId: string,
        @Query('download') download: string | undefined,
        @Res() res: Response,
    ) {
        const viewer = { userId: req.user.userId, role: req.user.role, siteId: req.user.siteId ?? null };
        const file = await this.signedUploads.getFile(viewer, ticketId, uploadId, fileId);
        const safeName = file.fileName.replace(/[^\w.-]/g, '_');
        const disposition = download === 'true' ? 'attachment' : 'inline';
        const csp = file.mimeType === 'application/pdf' ? "default-src 'none'" : "default-src 'none'; sandbox";
        res.set({
            'Content-Type': file.mimeType,
            'Content-Security-Policy': csp,
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'private, no-cache',
            'Content-Disposition': `${disposition}; filename="${safeName}"`,
        });
        res.sendFile(file.path, (err) => {
            if (err && !res.headersSent) res.status(404).json({ statusCode: 404, message: 'Berkas form ber-TTD tidak ditemukan' });
        });
    }
}
