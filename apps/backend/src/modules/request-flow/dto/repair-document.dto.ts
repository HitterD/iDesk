import { Transform } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';
import { PreviewFinalDocumentDto } from './preview-final-document.dto';

export const REPAIR_REASON_MIN = 5;
export const REPAIR_REASON_MAX = 500;

/** "Perbaiki dokumen": the same fields as the preview ICT just looked at, plus why and which version it replaces. */
export class RepairDocumentDto extends PreviewFinalDocumentDto {
    @IsString()
    @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
    @MinLength(REPAIR_REASON_MIN, { message: `Alasan perbaikan minimal ${REPAIR_REASON_MIN} karakter` })
    @MaxLength(REPAIR_REASON_MAX)
    reason: string;

    /** The document version on ICT's screen: a correction someone else saved meanwhile is not overwritten unseen. */
    @IsInt() @Min(1)
    replacesVersion: number;

    @IsOptional() @IsBoolean()
    saveForNext?: boolean;
}
