import { OmitType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsISO8601, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateIf, ValidateNested } from 'class-validator';
import { ApproverPickDto } from './approver-pick.dto';
import { CreateEFormRequestDto } from '../../eform-request/dto/create-eform-request.dto';
import { EFormType } from '../../eform-request/entities/eform-request.entity';
import { HARDWARE_TICKET_LIMITS, PNG_DATA_URL } from './create-hardware-ticket.dto';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MESSAGE = 'Tanggal harus berformat YYYY-MM-DD';

/**
 * The e-form request as the unified ticket form sends it.
 * Simple paper-upload flow is the default for all non-NAS types (`useAppApproval = false`);
 * setting `useAppApproval = true` (or `SYNOLOGY_NAS`) runs the legacy in-app approval flow.
 */
export class CreateEformTicketDto extends OmitType(CreateEFormRequestDto, ['gmApproverId', 'draftId', 'signatureData'] as const) {
    @Matches(ISO_DAY, { message: DATE_MESSAGE })
    @IsISO8601({ strict: true }, { message: DATE_MESSAGE })
    startDate: string;

    /** Slot 1 (VPN_2027: Kadep; legacy VPN: Atasan; others: Atasan langsung). */
    @IsOptional() @ValidateNested() @Type(() => ApproverPickDto)
    manager?: ApproverPickDto;

    /** Kadiv (Kepala Divisi) slot — VPN_2027 only; rejected on non-VPN forms. */
    @IsOptional() @ValidateNested() @Type(() => ApproverPickDto)
    kadiv?: ApproverPickDto;

    /** Slot GM (VPN: GM; others: Atasan tidak langsung). */
    @IsOptional() @ValidateNested() @Type(() => ApproverPickDto)
    gm?: ApproverPickDto;

    /** Optional target requester (ADMIN and AGENT_OPERATIONAL_SUPPORT only; enforced in RequestFlowService). */
    @IsOptional()
    @IsUUID()
    requesterId?: string;

    /** Legacy toggle: true = in-app manager/GM approval; false/omitted = simple paper-upload flow (except NAS). */
    @IsOptional()
    @IsBoolean()
    useAppApproval?: boolean;

    /** Requester signature PNG data URL: required in legacy/NAS flow (unless useSavedSignature or delegated for server auth check), optional in simple flow. */
    @ValidateIf((o: CreateEformTicketDto) =>
        Boolean(o.signatureData) || (!o.requesterId && (o.useAppApproval === true || o.formType === EFormType.SYNOLOGY_NAS) && !o.useSavedSignature),
    )
    @IsString()
    @MaxLength(HARDWARE_TICKET_LIMITS.signatureMaxChars)
    @Matches(PNG_DATA_URL, { message: 'Tanda tangan harus gambar PNG' })
    signatureData?: string;

    @IsOptional()
    @IsBoolean()
    useSavedSignature?: boolean;

    @IsOptional()
    @IsIn(['saved', 'draw', 'upload'])
    signatureSource?: 'saved' | 'draw' | 'upload';

    @IsOptional()
    @IsBoolean()
    saveForNext?: boolean;

    /** Left out for permanent access (Website, Email, Synology NAS). */
    @IsOptional()
    @Matches(ISO_DAY, { message: DATE_MESSAGE })
    @IsISO8601({ strict: true }, { message: DATE_MESSAGE })
    endDate?: string;
}
