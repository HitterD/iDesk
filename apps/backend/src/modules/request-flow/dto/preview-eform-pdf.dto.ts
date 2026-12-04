import { IsArray, IsBoolean, IsEnum, IsIn, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import { EFormType } from '../../eform-request/entities/eform-request.entity';
import { SynologyAccountStatus } from '../../eform-request/eform-roles.constants';
import { NAS_SERVER_IDS, type NasServerId } from '../../eform-request/dto/create-eform-request.dto';
import { HARDWARE_TICKET_LIMITS } from './create-hardware-ticket.dto';

/** Draft payload sent by the Create E-Form page to render a live inline/downloadable PDF before submission. */
export class PreviewEformPdfDto {
    @IsEnum(EFormType)
    formType: EFormType;

    @IsOptional() @IsString()
    requesterDepartment?: string;

    @IsOptional() @IsString()
    startDate?: string;

    @IsOptional() @IsString()
    endDate?: string;

    @IsOptional() @IsObject()
    formData?: Record<string, unknown>;

    @IsOptional() @IsString()
    requestedWebsites?: string;

    @IsOptional() @IsString()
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
}
