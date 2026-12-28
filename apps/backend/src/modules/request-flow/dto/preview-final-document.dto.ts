import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsISO8601, IsOptional, IsString, Matches, MaxLength, ValidateIf } from 'class-validator';
import { HARDWARE_TICKET_LIMITS, PNG_DATA_URL } from './create-hardware-ticket.dto';
import { FULFILL_FIELD_MAX } from './fulfill.dto';
import { DAY_MESSAGE, SignedFormChoiceDto } from './signed-form-choice.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** What ICT has filled in so far; the preview shows the document as it would be locked, empty fields stay empty. */
export class PreviewFinalDocumentDto extends SignedFormChoiceDto {
    @IsOptional() @IsString() @MaxLength(FULFILL_FIELD_MAX) @Transform(trim)
    server?: string;

    @IsOptional() @IsString() @MaxLength(FULFILL_FIELD_MAX) @Transform(trim)
    username?: string;

    @IsOptional() @IsString() @MaxLength(FULFILL_FIELD_MAX)
    password?: string;

    @IsOptional() @IsBoolean()
    passwordKept?: boolean;

    /** '' = the access has no end date. */
    @IsOptional() @ValidateIf((o: PreviewFinalDocumentDto) => o.accessExpiresAt !== '')
    @Matches(DAY, { message: DAY_MESSAGE }) @IsISO8601({ strict: true }, { message: DAY_MESSAGE })
    accessExpiresAt?: string;

    @ValidateIf((o: PreviewFinalDocumentDto) => Boolean(o.signatureData))
    @IsString() @MaxLength(HARDWARE_TICKET_LIMITS.signatureMaxChars)
    @Matches(PNG_DATA_URL, { message: 'Tanda tangan harus gambar PNG' })
    signatureData?: string;

    @IsOptional() @IsBoolean()
    useSavedSignature?: boolean;

    @IsOptional() @IsIn(['saved', 'draw', 'upload'])
    signatureSource?: 'saved' | 'draw' | 'upload';
}
