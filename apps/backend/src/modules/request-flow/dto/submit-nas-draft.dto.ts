import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, MaxLength, Min, ValidateIf } from 'class-validator';
import { HARDWARE_TICKET_LIMITS, PNG_DATA_URL } from './create-hardware-ticket.dto';

/**
 * Requester checks, accepts terms, signs, and submits a Synology NAS draft prepared by ICT.
 * Role/ownership is enforced in `NasDraftService` (ONLY `ctx.requesterId` is allowed; all others get 403).
 */
export class SubmitNasDraftDto {
    @IsBoolean()
    termsAccepted: boolean;

    /** The document version the requester read; a draft edited since must be read again before it is signed. */
    @IsInt()
    @Min(1)
    documentVersion: number;

    @ValidateIf((o: SubmitNasDraftDto) => Boolean(o.signatureData) || !o.useSavedSignature)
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
}
