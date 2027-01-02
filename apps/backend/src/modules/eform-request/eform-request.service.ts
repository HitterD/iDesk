import { Injectable, NotFoundException, ForbiddenException, BadRequestException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository, In, Not } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { canAccessDraft, isDraftIct, isUnsubmittedDraft } from '../request-flow/domain/eform-delegation';
import { Ticket } from '../ticketing/entities/ticket.entity';
import { EFormRequest, EFormStatus, EFormType, EFormApproval, EFormSignature, EFormCredential } from './entities';
import { EFormCredentialService } from './eform-credential.service';
import { CreateEFormRequestDto, ApproveManagerDto, SubmitCredentialDto, FulfillRequestDto } from './dto';
import { EFormPdfService } from './eform-pdf.service';
import { eformDocumentFileName } from './eform-document-file-name';
import { RequestFlow } from '../request-flow/entities/request-flow.entity';
import { ICT_NOTE_KEY, withoutIctNote } from '../request-flow/domain/ict-note';
import { VPN_PERMANENT_REFUSED, vpnPeriodError } from '../request-flow/domain/eform-period';
import { approversOfFlow } from './eform-approver-pdf';
import { nextDocumentNumber } from './eform-document-number';
import { SettingsService } from '../settings/settings.service';
import { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/entities/audit-log.entity';
import { User } from '../users/entities/user.entity';
import { UserRole } from '../users/enums/user-role.enum';
import { HandlingSiteService } from '../sites/handling-site.service';
import { EFormFlowMembership } from './ticket-link/eform-flow-membership.service';
import { SiteActor, assertSiteAccess, resolveSiteScope } from '../../shared/core/utils/site-scope.util';
import {
  ICT_ROLES,
  CREDENTIAL_READER_ROLES,
  DIRECT_TO_ICT_FORM_TYPES,
} from './eform-roles.constants';

/** These legacy routes take no date, so an old VPN request without a valid period can only be filed again. */
const assertVpnEnds = (request: EFormRequest): void => {
  if (request.formType === EFormType.VPN && vpnPeriodError(request)) throw new BadRequestException(VPN_PERMANENT_REFUSED);
};

/** The answers as sent, plus the Synology account choice the form asks for separately (only the fields given). */
const formDataOf = (dto: CreateEFormRequestDto): Record<string, unknown> => ({
  // The requester's answers can never pose as ICT's note.
  ...withoutIctNote({ formData: dto.formData ?? {} }).formData,
  ...(dto.synologyAccountStatus ? { synologyAccountStatus: dto.synologyAccountStatus } : {}),
  ...(dto.synologyAccountName?.trim() ? { synologyAccountName: dto.synologyAccountName.trim() } : {}),
  ...(dto.selectedNasServers?.length ? { selectedNasServers: dto.selectedNasServers } : {}),
  ...(dto.requesterDivision?.trim() ? { divisi: dto.requesterDivision.trim() } : {}),
});

/** What the form prints under the applicant: what they typed, else their profile. */
const profileFields = (dto: CreateEFormRequestDto, user: User | null) => ({
  requesterDepartment: dto.requesterDepartment?.trim() || user?.department?.name || '',
  requesterJobTitle: dto.requesterJobTitle?.trim() || user?.jobTitle || '',
});

/** Proposals from a ticket that were never signed (or were dropped) stay out of the e-form lists. */
const UNLISTED = [EFormStatus.DRAFT, EFormStatus.CANCELLED];

/** Synology (and any future direct type) skips manager approval entirely. */
const goesDirectToIct = (formType: EFormType): boolean =>
  (DIRECT_TO_ICT_FORM_TYPES as readonly string[]).includes(formType);

@Injectable()
export class EFormRequestService {
  constructor(
    private readonly auditService: AuditService,
    @InjectRepository(EFormRequest)
    private readonly eformRequestRepository: Repository<EFormRequest>,
    @InjectRepository(EFormApproval)
    private readonly eformApprovalRepository: Repository<EFormApproval>,
    @InjectRepository(EFormSignature)
    private readonly eformSignatureRepository: Repository<EFormSignature>,
    @InjectRepository(EFormCredential)
    private readonly eformCredentialRepository: Repository<EFormCredential>,
    private readonly credentialService: EFormCredentialService,
    private readonly pdfService: EFormPdfService,
    private readonly settingsService: SettingsService,
    private readonly eventEmitter: EventEmitter2,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly handlingSites: HandlingSiteService,
    @Optional() private readonly flows?: EFormFlowMembership,
  ) {}

  /** An e-form on a request ticket is given and confirmed on the ticket (POST /request-flow/:ticketId/fulfill), never here. */
  private async assertNotInFlow(requestId: string): Promise<void> {
    if (await this.flows?.has(requestId)) throw new BadRequestException('Pengajuan ini diproses lewat tiketnya');
  }

  async getVpnTerms() {
    return this.settingsService.getSetting<string>('eform.vpn.terms', `
      <ol style="list-style-type: decimal; padding-left: 1.25rem; margin: 0; line-height: 1.6;">
        <li style="margin-bottom: 0.75rem;">Divisi ICT tidak bertanggung jawab terhadap pelanggaran keamanan maupun upaya perusakan komputer dan/atau perangkat lain yang anda gunakan selama terhubung dengan menggunakan VPN. Semua masalah lisensi yang mungkin akan menimbulkan biaya karena penggunaan aplikasi ilegal saat terhubung ke VPN merupakan tanggung jawab pemohon sepenuhnya. Akses ke VPN PT.SANTOS JAYA ABADI hanya boleh digunakan untuk hal-hal yang berkaitan dengan pekerjaan. Software VPN beserta kredensialnya tidak boleh dibagikan oleh pemohon kepada pihak lain dalam kondisi apapun. Pemohon tidak diperkenankan menggunakan aplikasi remote service pihak ketiga (Misal: TeamViewer, LogMeIn, GoToMyPC, peer-to-peer networking, dll) saat terhubung ke VPN PT.SANTOS JAYA ABADI.</li>
        <li style="margin-bottom: 0.75rem;">Semua akses ke jaringan VPN PT.SANTOS JAYA ABADI tercatat dan diawasi.</li>
        <li style="margin-bottom: 0.75rem;">Komputer yang digunakan untuk terhubung ke VPN wajib terpasang antivirus dan memiliki database up to date.</li>
        <li style="margin-bottom: 0.75rem;">Pemohon yang diberi akses VPN berkewajiban untuk menjaga kerahasiaan data dan/atau informasi milik perusahaan, apabila terbukti dengan sengaja dan/atau karena kelalaian menyebabkan kerugian dan/atau potensi kerugian bagi perusahaan,maka dengan ini pemohon menyatakan bersedia diberi sangsi sesuai peraturan perusahaan yang berlaku.</li>
        <li style="margin-bottom: 0.75rem;">Semua insiden terkait keamanan informasi yang terjadi selama menggunakan dan atau memiliki akses VPN wajib dilaporkan kepada pihak ICT. Contoh: kehilangan laptop yang terpasang akses VPN, laptop yang digunakan terkena malware, dsb.</li>
      </ol>
    `);
  }


  async setVpnTerms(terms: string, userId: string, actor: SiteActor) {
    // Terms are global but we still assert the actor is allowed to touch settings
    // (ADMIN only — enforced at controller). We keep the call for consistency.
    assertSiteAccess(actor, null); // ADMIN/MANAGER pass; others would have been rejected by @Roles
    return this.settingsService.setSetting('eform.vpn.terms', terms, userId, 'VPN E-Form Terms & Conditions');
  }

  async createRequest(userId: string, userFullName: string, dto: CreateEFormRequestDto) {
    if (dto.formType === EFormType.VPN) {
      throw new BadRequestException(
        'Pengajuan VPN baru melalui jalur lama tidak lagi diterima karena wajib mengikuti ketentuan TTD 2027. Gunakan alur pengajuan E-Form terbaru (POST /request-flow/eform).',
      );
    }

    const requester = await this.userRepo.findOne({ where: { id: userId } as any, relations: ['department'] });
    const requesterSiteId = await this.handlingSites.handlingSiteId(requester?.siteId ?? null);
    const requesterName = dto.requesterName?.trim() || userFullName;

    // Synology goes straight to IT: no manager gate, so no approver to assign.
    const directToIct = goesDirectToIct(dto.formType);
    if (!directToIct && !dto.managerId) {
      throw new BadRequestException('Atasan penyetuju wajib dipilih untuk jenis akses ini');
    }

    const gmApproverId = directToIct ? null : dto.gmApproverId ?? null;
    if (gmApproverId) await this.assertActiveUser(gmApproverId, userId);

    const draft = dto.draftId ? await this.loadOwnDraft(dto.draftId, userId) : null;
    const fields = {
      formType: dto.formType,
      status: directToIct ? EFormStatus.PENDING_ICT : EFormStatus.PENDING_MANAGER,
      requesterId: userId,
      requesterName,
      requesterEmail: requester?.email ?? null,
      ...profileFields(dto, requester),
      formData: formDataOf(dto),
      requestedWebsites: dto.requestedWebsites,
      networkPurpose: dto.networkPurpose,
      termsAccepted: dto.termsAccepted,
      currentApproverId: directToIct ? null : dto.managerId,
      // Every signed form needs the GM. Left out here, ICT adds the paper signature; the request never skips the step.
      requiresGm: !directToIct,
      gmApproverId,
      siteId: requesterSiteId,
      submittedAt: new Date(),
    };
    // A draft keeps its id (and its link to the ticket it was proposed from); the requester's answers replace IT's.
    const request = draft
      ? this.eformRequestRepository.merge(draft, fields)
      : this.eformRequestRepository.create(fields);

    // The number is taken with the save, under its lock, so two submissions never share one.
    const savedRequest = await this.eformRequestRepository.manager.transaction(async (manager) => {
      if (!request.documentNumber) request.documentNumber = await nextDocumentNumber(manager, dto.formType);
      return manager.save(EFormRequest, request);
    });

    await this.eformSignatureRepository.save({
      eformRequestId: savedRequest.id,
      signerId: userId,
      signerName: requesterName,
      signatureData: dto.signatureData,
      signerRole: 'REQUESTER',
    });

    if (directToIct) {
      // Nobody is notified by the manager path, so tell IT directly.
      this.eventEmitter.emit('eform.direct-to-ict', { request: savedRequest });
      return savedRequest;
    }

    await this.eformApprovalRepository.save({
      eformRequestId: savedRequest.id,
      approverId: dto.managerId,
      role: 'MANAGER',
      action: 'PENDING',
      sequence: 2,
    });

    this.eventEmitter.emit('eform.submitted', { request: savedRequest, managerId: dto.managerId });

    return savedRequest;
  }

  /**
   * An e-form filed from the unified ticket form, inside the ticket's transaction: it waits in PENDING_REVIEW for IT
   * to pick the approval route, so no approver is assigned, no approval row is created and nobody is notified here.
   * The document number is taken under its lock in the same transaction; the requester's signature is kept as before.
   */
  async createForTicket(
    manager: EntityManager,
    userId: string,
    userFullName: string,
    dto: Omit<CreateEFormRequestDto, 'signatureData'> & { signatureData?: string; approvalMode?: 'PAPER_UPLOAD' | 'IN_APP'; requiresGm?: boolean; /** No signer was named: nothing to upload, so ICT can start. */ withoutSignedForm?: boolean },
    sourceTicketId: string,
    gmApproverId: string | null = null,
    options?: { draft?: boolean; proposedById?: string | null },
  ): Promise<EFormRequest> {
    const requester = await this.userRepo.findOne({ where: { id: userId } as any, relations: ['department'] });
    const requesterName = dto.requesterName?.trim() || userFullName;
    const isDraft = options?.draft === true;
    const approvalMode = dto.approvalMode ?? 'IN_APP';
    const isPaperUpload = approvalMode === 'PAPER_UPLOAD';
    const request = manager.create(EFormRequest, {
      formType: dto.formType,
      status: isDraft ? EFormStatus.DRAFT : !isPaperUpload ? EFormStatus.PENDING_REVIEW : dto.withoutSignedForm ? EFormStatus.PENDING_ICT : EFormStatus.AWAITING_SIGNED_UPLOAD,
      approvalMode,
      requesterId: userId,
      requesterName,
      requesterEmail: requester?.email ?? null,
      ...profileFields(dto as CreateEFormRequestDto, requester),
      formData: formDataOf(dto as CreateEFormRequestDto),
      requestedWebsites: dto.requestedWebsites,
      networkPurpose: dto.networkPurpose,
      termsAccepted: isDraft ? false : dto.termsAccepted,
      currentApproverId: null,
      proposedById: isDraft ? (options?.proposedById ?? null) : null,
      requiresGm: dto.requiresGm ?? dto.formType !== EFormType.SYNOLOGY_NAS,
      gmApproverId,
      siteId: await this.handlingSites.handlingSiteId(requester?.siteId ?? null),
      sourceTicketId,
      submittedAt: isDraft ? null : new Date(),
      documentNumber: isDraft ? null : await nextDocumentNumber(manager, dto.formType),
    });
    const saved = await manager.save(EFormRequest, request);
    if (!isDraft && dto.signatureData) {
      await manager.save(EFormSignature, {
        eformRequestId: saved.id,
        signerId: userId,
        signerName: requesterName,
        signatureData: dto.signatureData,
        signerRole: 'REQUESTER',
      });
    }
    return saved;
  }

  /**
   * Mark a request fulfilled without issuing credentials.
   *
   * For access granted on an account the requester already owns (extra
   * Synology shared folders), there is no username or password to hand over —
   * `submitCredentials` would have no legitimate values to store, so this is
   * the only route from PENDING_ICT to CONFIRMED for those requests.
   */
  async fulfillRequest(
    actor: SiteActor,
    requestId: string,
    userId: string,
    userRole: UserRole,
    dto: FulfillRequestDto,
  ) {
    const request = await this.eformRequestRepository.findOne({ where: { id: requestId } });
    if (!request) throw new NotFoundException('Request not found');

    assertSiteAccess(actor, request.siteId);

    if (!ICT_ROLES.includes(userRole)) {
      throw new ForbiddenException('Not authorized to fulfill this request');
    }
    if (request.status !== EFormStatus.PENDING_ICT) {
      throw new BadRequestException('Invalid state');
    }
    await this.assertNotInFlow(requestId);
    assertVpnEnds(request);

    request.formData = {
      ...(request.formData ?? {}),
      [ICT_NOTE_KEY]: dto.notes,
      ...(dto.accountName ? { fulfilledAccountName: dto.accountName } : {}),
      fulfilledWithoutCredentials: true,
    };
    request.status = EFormStatus.CONFIRMED;
    request.resolvedAt = new Date();
    const savedRequest = await this.eformRequestRepository.save(request);

    this.eventEmitter.emit('eform.fulfilled', { request: savedRequest });

    this.auditService.logAsync({
      userId,
      action: AuditAction.EFORM_FULFILL,
      entityType: 'EFormRequest',
      entityId: requestId,
      description: 'Fulfilled E-Form Request without credentials',
      newValue: { notes: dto.notes },
    });

    return savedRequest;
  }

  async approveByManager(requestId: string, managerId: string, managerName: string, dto: ApproveManagerDto) {
    const request = await this.eformRequestRepository.findOne({ where: { id: requestId } });
    if (!request) throw new NotFoundException('Request not found');
    if (request.status !== EFormStatus.PENDING_MANAGER) throw new BadRequestException('Invalid state');
    if (request.currentApproverId !== managerId) throw new ForbiddenException('Not your approval');

    if (dto.action === 'REJECT') {
      request.status = EFormStatus.REJECTED;
      request.rejectionReason = dto.rejectionReason || '';
      const saved = await this.eformRequestRepository.save(request);
      await this.eformApprovalRepository.update(
        { eformRequestId: requestId, approverId: managerId, role: 'MANAGER' },
        { action: 'REJECTED', actionAt: new Date(), notes: dto.rejectionReason },
      );
      this.eventEmitter.emit('eform.rejected', { request: saved });
      return saved;
    }

    await this.eformSignatureRepository.save({
      eformRequestId: requestId,
      signerId: managerId,
      signerName: managerName,
      signatureData: dto.signatureData,
      signerRole: 'MANAGER',
    });

    await this.eformApprovalRepository.update(
      { eformRequestId: requestId, approverId: managerId, role: 'MANAGER' },
      { action: 'APPROVED', actionAt: new Date() },
    );

    // If a chosen GM became inactive before manager approved, fall back to IT review rather than assigning an inactive GM.
    if (request.requiresGm && request.gmApproverId && !(await this.isUserActive(request.gmApproverId))) {
      request.status = EFormStatus.PENDING_REVIEW;
      request.currentApproverId = null;
      request.gmApproverId = null;
      const savedRequest = await this.eformRequestRepository.save(request);
      this.eventEmitter.emit('eform.manager-approved', { request: savedRequest });
      return savedRequest;
    }

    // With the GM step on, a chosen active GM approves in iDesk; without one, IT uploads the paper-signed form
    // (EFormDocumentService). Without the GM step the request goes straight to IT.
    request.status = request.requiresGm ? EFormStatus.PENDING_GM : EFormStatus.PENDING_ICT;
    request.currentApproverId = request.requiresGm ? request.gmApproverId : null;
    const savedRequest = await this.eformRequestRepository.save(request);

    if (savedRequest.status === EFormStatus.PENDING_GM && savedRequest.gmApproverId) {
      await this.eformApprovalRepository.save({
        eformRequestId: requestId,
        approverId: savedRequest.gmApproverId,
        role: 'GM',
        action: 'PENDING',
        sequence: 3,
      });
      this.eventEmitter.emit('eform.gm-requested', { request: savedRequest, gmId: savedRequest.gmApproverId });
    }
    this.eventEmitter.emit('eform.manager-approved', { request: savedRequest });

    return savedRequest;
  }

  async submitCredentials(
    actor: SiteActor,
    requestId: string,
    agentId: string,
    userRole: UserRole,
    dto: SubmitCredentialDto,
  ) {
    const request = await this.eformRequestRepository.findOne({ where: { id: requestId } });
    if (!request) throw new NotFoundException('Request not found');

    assertSiteAccess(actor, request.siteId);

    if (!ICT_ROLES.includes(userRole)) {
      throw new ForbiddenException('Not authorized to submit credentials');
    }
    if (request.status !== EFormStatus.PENDING_ICT) throw new BadRequestException('Invalid state');
    await this.assertNotInFlow(requestId);
    assertVpnEnds(request);

    const encUser = this.credentialService.encrypt(dto.username);
    const encPass = this.credentialService.encrypt(dto.password);

    await this.eformCredentialRepository.save({
      eformRequestId: requestId,
      encryptedUsername: encUser.ciphertext,
      encryptedPassword: encPass.ciphertext,
      iv: encUser.iv,
      authTag: encUser.authTag,
      passwordIv: encPass.iv,
      passwordAuthTag: encPass.authTag,
      vpnServer: dto.vpnServer || '',
      notes: dto.notes || '',
      provisionedById: agentId,
      accessCreatedAt: new Date(),
    });

    request.status = EFormStatus.CONFIRMED;
    request.resolvedAt = new Date();
    const savedRequest = await this.eformRequestRepository.save(request);

    this.eventEmitter.emit('eform.ict-confirmed', { request: savedRequest });

    return savedRequest;
  }

  async getCredentials(actor: SiteActor, requestId: string, userId: string, userRole: UserRole) {
    const request = await this.eformRequestRepository.findOne({ where: { id: requestId } });
    if (!request) throw new NotFoundException('Request not found');

    const isICT = CREDENTIAL_READER_ROLES.includes(userRole);
    const isRequester = request.requesterId === userId;
    if (!isICT && !isRequester) throw new ForbiddenException('Access denied');
    // The requester keeps access when another site's ICT handles the request; staff stay site-scoped.
    if (!isRequester) assertSiteAccess(actor, request.siteId);

    const credential = await this.eformCredentialRepository.findOne({ where: { eformRequestId: requestId } });
    if (!credential) throw new NotFoundException('Credentials not ready');

    const username = this.credentialService.decrypt(credential.encryptedUsername, credential.iv, credential.authTag);
    const password = this.credentialService.decryptPassword(credential);

    this.auditService.logAsync({
      userId,
      action: AuditAction.CREDENTIALS_VIEWED,
      entityType: 'EFormRequest',
      entityId: requestId,
      description: 'Viewed E-Form credentials',
    });

    return {
      username,
      password,
      passwordKept: Boolean(credential.passwordKept),
      vpnServer: credential.vpnServer,
      notes: credential.notes,
      provisionedAt: credential.provisionedAt,
    };
  }

  /** A proposal from a ticket that only its requester may complete, and only once. */
  private async loadOwnDraft(draftId: string, userId: string): Promise<EFormRequest> {
    const draft = await this.eformRequestRepository.findOne({ where: { id: draftId } });
    if (!draft || draft.requesterId !== userId) throw new NotFoundException('Usulan akses tidak ditemukan');
    if (draft.status !== EFormStatus.DRAFT) throw new BadRequestException('Usulan ini sudah diajukan atau dibatalkan');
    await this.assertNotInFlow(draft.id);
    return draft;
  }

  async getMyRequests(userId: string) {
    // Unsigned proposals live in their ticket until the requester submits them.
    return this.eformRequestRepository.find({
      where: { requesterId: userId, status: Not(In(UNLISTED)) },
      order: { createdAt: 'DESC' },
    });
  }

  async getPendingApprovals(userId: string) {
    if (!userId || !(await this.isUserActive(userId))) return [];
    return this.eformRequestRepository.find({
      where: { currentApproverId: userId, status: In([EFormStatus.PENDING_MANAGER, EFormStatus.PENDING_GM]) },
      order: { createdAt: 'DESC' },
    });
  }

  async findAll(actor: SiteActor) {
    const scope = resolveSiteScope(actor);
    if (scope.mode === 'all') {
      return this.eformRequestRepository.find({ where: { status: Not(In(UNLISTED)) }, order: { createdAt: 'DESC' } });
    }
    if (scope.mode === 'none') {
      return [];
    }
    return this.eformRequestRepository.find({
      where: { siteId: scope.siteId as any, status: Not(In(UNLISTED)) },
      order: { createdAt: 'DESC' },
    });
  }

  /** A draft nobody submitted yet is open only to the people of `canAccessDraft`; the rules for submitted requests do not apply then (returns true). */
  private async assertDraftReadable(actor: SiteActor, request: EFormRequest, userId?: string): Promise<boolean> {
    if (!isUnsubmittedDraft(request)) return false;
    const ticket = request.sourceTicketId
      ? await this.eformRequestRepository.manager?.findOne(Ticket, { where: { id: request.sourceTicketId }, select: ['id', 'siteId', 'createdById'] })
      : null;
    // A proposal raised in the chat of an ordinary ticket was prepared by its proposer, not by who filed the ticket.
    const inFlow = (await this.flows?.has(request.id)) ?? true;
    const createdById = inFlow ? ticket?.createdById : request.proposedById;
    const viewer = { userId, role: actor.role, siteId: actor.siteId };
    if (!canAccessDraft(viewer, { requesterId: request.requesterId, createdById, siteId: ticket?.siteId ?? request.siteId })) {
      throw new ForbiddenException('Access denied to this request');
    }
    return true;
  }

  async getDetails(actor: SiteActor, id: string, userId?: string) {
    const request = await this.eformRequestRepository.findOne({
      where: { id },
      relations: ['signatures', 'approvals'],
    });
    if (!request) throw new NotFoundException('Request not found');
    const isOpenDraft = await this.assertDraftReadable(actor, request, userId);

    const isPrivileged = [
      UserRole.ADMIN,
      UserRole.MANAGER,
      UserRole.AGENT_ADMIN,
      UserRole.AGENT,
      UserRole.AGENT_OPERATIONAL_SUPPORT,
      UserRole.AGENT_ORACLE,
      UserRole.AGENT_WEB_DEV,
      UserRole.AGENT_MOBILE_DEV,
    ].includes(actor.role);

    const isRequester = Boolean(userId && request.requesterId === userId);
    const isApprover = Boolean(
      userId && (
        request.currentApproverId === userId ||
        request.approvals?.some((a: any) => a.approverId === userId)
      )
    );

    if (!isOpenDraft && !isPrivileged && !isRequester && !isApprover) {
      throw new ForbiddenException('Access denied to this request');
    }

    if (!isOpenDraft && !isRequester && !isApprover) {
      assertSiteAccess(actor, request.siteId);
    }

    // Only the name: loading the user relation would also return their password hash.
    const gm = request.gmApproverId
      ? await this.userRepo.findOne({ where: { id: request.gmApproverId }, select: { id: true, fullName: true } })
      : null;
    return Object.assign(request, { gmApproverName: gm?.fullName ?? null });
  }

  /** Checks whether a user account exists and is active (returns true if repo mock has no `exists`). */
  private async isUserActive(userId: string): Promise<boolean> {
    if (typeof this.userRepo?.exists !== 'function') return true;
    return this.userRepo.exists({ where: { id: userId, isActive: true } as any });
  }

  /** A GM picked by the requester or ICT must be an active user other than the requester. */
  async assertActiveUser(userId: string, requesterId: string): Promise<void> {
    if (userId === requesterId) throw new BadRequestException('GM tidak boleh pemohon sendiri');
    const exists = await this.userRepo.exists({ where: { id: userId, isActive: true } as any });
    if (!exists) throw new BadRequestException('GM yang dipilih tidak ditemukan atau tidak aktif');
  }

  async rejectRequest(
    actor: SiteActor,
    requestId: string,
    userId: string,
    userRole: UserRole,
    reason: string,
  ) {
    const request = await this.eformRequestRepository.findOne({ where: { id: requestId } });
    if (!request) throw new NotFoundException('Request not found');

    // A designated approver retains access when another site's ICT handles the request.
    const isApprover = request.currentApproverId === userId;
    const isICT = ICT_ROLES.includes(userRole);
    if (!isApprover && !isICT) throw new ForbiddenException('Not authorized to reject this request');
    if (!isApprover) assertSiteAccess(actor, request.siteId);

    // Done requests stay done; an unsigned proposal from a ticket is withdrawn there, not rejected.
    const closed = [EFormStatus.CONFIRMED, EFormStatus.REJECTED, EFormStatus.DRAFT, EFormStatus.CANCELLED];
    if (closed.includes(request.status)) {
      throw new BadRequestException('Invalid state');
    }

    request.status = EFormStatus.REJECTED;
    request.rejectionReason = reason;
    const savedRequest = await this.eformRequestRepository.save(request);

    this.eventEmitter.emit('eform.rejected', { request: savedRequest, userId });

    this.auditService.logAsync({
      userId,
      action: AuditAction.EFORM_REJECT,
      entityType: 'EFormRequest',
      entityId: requestId,
      description: 'Rejected E-Form Request',
      newValue: { reason },
    });

    return savedRequest;
  }

  async generatePdf(actor: SiteActor, id: string, userId?: string): Promise<Buffer> {
    return (await this.generatePdfFile(actor, id, userId)).buffer;
  }

  /** The PDF and its tidy download name (`F-ICT-04_<JENIS>_<NOMOR>_<PEMOHON>_v<N>[_TTD].pdf`). */
  async generatePdfFile(actor: SiteActor, id: string, userId?: string): Promise<{ buffer: Buffer; fileName: string }> {
    const request = await this.eformRequestRepository.findOne({
      where: { id },
      relations: ['signatures', 'signatures.signer', 'approvals', 'requester', 'currentApprover'],
    });
    if (!request) throw new NotFoundException('Request not found');
    const isOpenDraft = await this.assertDraftReadable(actor, request, userId);

    const isPrivileged = [
      UserRole.ADMIN,
      UserRole.MANAGER,
      UserRole.AGENT_ADMIN,
      UserRole.AGENT,
      UserRole.AGENT_OPERATIONAL_SUPPORT,
      UserRole.AGENT_ORACLE,
      UserRole.AGENT_WEB_DEV,
      UserRole.AGENT_MOBILE_DEV,
    ].includes(actor.role);

    const isRequester = Boolean(userId && request.requesterId === userId);
    const isApprover = Boolean(
      userId && (
        request.currentApproverId === userId ||
        request.approvals?.some((a: any) => a.approverId === userId)
      )
    );

    if (!isOpenDraft && !isPrivileged && !isRequester && !isApprover) {
      throw new ForbiddenException('Access denied to this request');
    }

    // Enforce site isolation BEFORE attempting to decrypt any credentials (P0)
    if (!isOpenDraft && !isRequester && !isApprover) {
      assertSiteAccess(actor, request.siteId);
    }

    let credentialData: any = null;
    // The creator of a draft may be staff of another site: they read the draft, never stored credentials.
    const isICT = CREDENTIAL_READER_ROLES.includes(actor.role) && (!isOpenDraft || isDraftIct({ role: actor.role, siteId: actor.siteId }, request.siteId));

    // Kredensial rahasia (username & password VPN) hanya diekspos ke ICT (aturan pembaca yang sama dengan endpoint kredensial) dan Pemohon
    if (isICT || isRequester) {
      const rawCred = await this.eformCredentialRepository.findOne({
        where: { eformRequestId: id },
        relations: ['provisionedBy'],
      });

      if (rawCred) {
        this.auditService.logAsync({
          userId: userId!,
          action: AuditAction.CREDENTIALS_VIEWED,
          entityType: 'EFormRequest',
          entityId: id,
          description: 'Opened the E-Form PDF with its credentials',
        });
        try {
          const username = this.credentialService.decrypt(rawCred.encryptedUsername, rawCred.iv, rawCred.authTag);
          const password = this.credentialService.decryptPassword(rawCred);
          credentialData = {
            username,
            password,
            vpnServer: rawCred.vpnServer,
            notes: rawCred.notes,
            provisionedAt: rawCred.provisionedAt,
            accessCreatedAt: rawCred.accessCreatedAt,
            accessExpiresAt: rawCred.accessExpiresAt,
            provisionedByName: rawCred.provisionedBy?.fullName || rawCred.provisionedBy?.email || 'Admin ICT',
          };
        } catch {
          // Continue if credential decryption fails
        }
      }
    }

    const flow = await this.eformRequestRepository.manager.findOne(RequestFlow, { where: { eformRequestId: id } });
    const buffer = await this.pdfService.generatePdf(request, credentialData, undefined, flow ? approversOfFlow(flow) : undefined);
    const fileName = eformDocumentFileName({
      formType: request.formType,
      number: request.documentNumber || id,
      requesterName: request.requesterName,
      version: flow?.documentVersion ?? 1,
      signed: request.status === EFormStatus.CONFIRMED,
    });
    return { buffer, fileName };
  }
}

