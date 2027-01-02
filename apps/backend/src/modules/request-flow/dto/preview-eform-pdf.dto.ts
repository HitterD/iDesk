import { Type } from 'class-transformer';
import {
    ValidateNested, IsArray, IsBoolean, IsEnum, IsIn, IsISO8601, IsObject, IsOptional, IsString, IsUUID, Matches, MaxLength, Validate,
    type ValidatorConstraintInterface, ValidatorConstraint,
} from 'class-validator';
import { EFormType } from '../../eform-request/entities/eform-request.entity';
import { SynologyAccountStatus } from '../../eform-request/eform-roles.constants';
import { NAS_SERVER_IDS, type NasServerId } from '../../eform-request/dto/create-eform-request.dto';
import { ApproverPickDto } from './approver-pick.dto';
import { HARDWARE_TICKET_LIMITS } from './create-hardware-ticket.dto';

export const PREVIEW_FORM_DATA_MAX_BYTES = 32_768;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

@ValidatorConstraint({ name: 'maxJsonBytes', async: false })
class MaxFormDataBytesConstraint implements ValidatorConstraintInterface {
    validate(value: unknown): boolean {
        if (value == null) return true;
        try {
            return Buffer.byteLength(JSON.stringify(value), 'utf8') <= PREVIEW_FORM_DATA_MAX_BYTES;
        } catch {
            return false;
        }
    }

    defaultMessage(): string {
        return `Data isian terlalu besar (maks. ${PREVIEW_FORM_DATA_MAX_BYTES} byte)`;
    }
}

/** Draft payload sent by the Create E-Form page to render a live inline/downloadable PDF before submission. */
export class PreviewEformPdfDto {
    /** Optional target requester (ADMIN and AGENT_OPERATIONAL_SUPPORT only; enforced in EformSignedUploadService). */
    @IsOptional() @IsUUID()
    requesterId?: string;

    @IsEnum(EFormType)
    formType: EFormType;

    @IsOptional() @IsString() @MaxLength(120)
    requesterDepartment?: string;

    @IsOptional() @IsString() @MaxLength(120)
    requesterDivision?: string;

    @IsOptional() @IsString() @MaxLength(120)
    requesterJobTitle?: string;

    @IsOptional() @IsString() @MaxLength(32)
    @Matches(ISO_DAY, { message: 'Tanggal mulai harus YYYY-MM-DD' })
    @IsISO8601({ strict: true })
    startDate?: string;

    @IsOptional() @IsString() @MaxLength(32)
    @Matches(ISO_DAY, { message: 'Tanggal selesai harus YYYY-MM-DD' })
    @IsISO8601({ strict: true })
    endDate?: string;

    @IsOptional() @IsObject() @Validate(MaxFormDataBytesConstraint)
    formData?: Record<string, unknown>;

    @IsOptional() @IsString() @MaxLength(4000)
    requestedWebsites?: string;

    @IsOptional() @IsString() @MaxLength(2000)
    networkPurpose?: string;

    @IsOptional() @IsEnum(SynologyAccountStatus)
    synologyAccountStatus?: SynologyAccountStatus;

    @IsOptional() @IsString() @MaxLength(120)
    synologyAccountName?: string;

    @IsOptional() @IsArray() @IsIn(NAS_SERVER_IDS, { each: true })
    selectedNasServers?: NasServerId[];

    @IsOptional() @IsBoolean()
    useSavedSignature?: boolean;

    @IsOptional() @IsString() @MaxLength(HARDWARE_TICKET_LIMITS.signatureMaxChars)
    signatureData?: string;

    @IsOptional() @IsBoolean()
    useAppApproval?: boolean;

    /** The signers picked so far; any may be missing while the form is being filled. `kadiv` is VPN_2027 only. */
    @IsOptional() @ValidateNested() @Type(() => ApproverPickDto)
    manager?: ApproverPickDto;

    @IsOptional() @ValidateNested() @Type(() => ApproverPickDto)
    kadiv?: ApproverPickDto;

    @IsOptional() @ValidateNested() @Type(() => ApproverPickDto)
    gm?: ApproverPickDto;
}
