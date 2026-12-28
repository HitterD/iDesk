import { Transform } from 'class-transformer';
import {
    IsBoolean, IsIn, IsISO8601, IsOptional, IsString, Matches, MaxLength, Validate, ValidateIf,
    ValidatorConstraint, type ValidatorConstraintInterface,
} from 'class-validator';
import { DEFAULT_TIMEZONE, localDateKey } from '../../sla-config/business-hours.calc';
import { HARDWARE_TICKET_LIMITS, PNG_DATA_URL } from './create-hardware-ticket.dto';
import { DAY_MESSAGE as DATE_MESSAGE, SignedFormChoiceDto } from './signed-form-choice.dto';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const PAST_DATE_MESSAGE = 'Tanggal berakhir tidak boleh sebelum hari ini';

@ValidatorConstraint({ name: 'notPastWibDate', async: false })
class NotPastWibDateConstraint implements ValidatorConstraintInterface {
    validate(value: unknown): boolean {
        if (typeof value !== 'string' || !ISO_DAY.test(value)) return true;
        return value >= localDateKey(new Date(), DEFAULT_TIMEZONE);
    }

    defaultMessage(): string {
        return PAST_DATE_MESSAGE;
    }
}

export type FulfillMode = 'CREDENTIALS' | 'NO_CREDENTIALS';
export const FULFILL_MODES: readonly FulfillMode[] = ['CREDENTIALS', 'NO_CREDENTIALS'];
export const FULFILL_FIELD_MAX = 255;
export const FULFILL_NOTE_MAX = 2000;
export const FULFILL_NOTE_MIN = 10;

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/**
 * IT gives the requested access: either with a username and password (stored encrypted) or without credentials (an
 * account the requester already has; the note says what was done). VPN always takes credentials. The signature is IT's, as on the paper form.
 * With a signed form (`uploadId` or `scanVersion`) the final document is made from it and the request is done.
 */
export class FulfillDto extends SignedFormChoiceDto {
    @IsIn(FULFILL_MODES)
    mode: FulfillMode;

    @IsOptional() @IsString() @MaxLength(FULFILL_FIELD_MAX) @Transform(trim)
    username?: string;

    /** Not trimmed: a password may start or end with a space. */
    @IsOptional() @IsString() @MaxLength(FULFILL_FIELD_MAX)
    password?: string;

    /** VPN only: no new password, the one the requester already has stays valid. */
    @IsOptional()
    @IsBoolean()
    passwordKept?: boolean;

    @IsOptional() @IsString() @MaxLength(FULFILL_FIELD_MAX) @Transform(trim)
    server?: string;

    @IsOptional() @IsString() @MaxLength(FULFILL_NOTE_MAX) @Transform(trim)
    note?: string;

    @IsOptional() @IsString() @MaxLength(FULFILL_FIELD_MAX) @Transform(trim)
    accountName?: string;

    /** Expiry date (YYYY-MM-DD, '' = no end date) saved to EFormCredential.accessExpiresAt and formData.sampaiTanggal. */
    @IsOptional()
    @ValidateIf((o: FulfillDto) => o.accessExpiresAt !== '')
    @Matches(ISO_DAY, { message: DATE_MESSAGE })
    @IsISO8601({ strict: true }, { message: DATE_MESSAGE })
    @Validate(NotPastWibDateConstraint)
    accessExpiresAt?: string;

    /** Sent when an agent picked "Resolved": the requester's confirmation is skipped and the request finishes now. */
    @IsOptional()
    @IsBoolean()
    complete?: boolean;

    /** At the signed-upload wait stage: administrative closure with a reason, not an access grant. */
    @IsOptional()
    @IsBoolean()
    withoutRequester?: boolean;

    @ValidateIf((o: FulfillDto) => Boolean(o.signatureData))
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
