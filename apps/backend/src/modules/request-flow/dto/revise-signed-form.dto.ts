import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';

export const REVISE_REASON_MIN = 5;
export const REVISE_REASON_MAX = 1000;

export class ReviseSignedFormDto {
    @IsString()
    @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
    @MinLength(REVISE_REASON_MIN, { message: `Alasan revisi minimal ${REVISE_REASON_MIN} karakter` })
    @MaxLength(REVISE_REASON_MAX)
    reason: string;
}
