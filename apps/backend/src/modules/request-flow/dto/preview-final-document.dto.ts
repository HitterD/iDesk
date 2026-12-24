import { Transform, Type } from 'class-transformer';
import {
    ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested,
} from 'class-validator';
import { FULFILL_FIELD_MAX } from './fulfill.dto';
import { HARDWARE_TICKET_LIMITS, PNG_DATA_URL } from './create-hardware-ticket.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const CORNER_NUMBERS = 8;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MESSAGE = 'Tanggal berakhir harus berformat YYYY-MM-DD';

/** One cell on the scan: its corners as fractions of the page (see `CellPosition`) and the paper colour around the text. */
export class CellPositionDto {
    @IsArray() @ArrayMinSize(CORNER_NUMBERS) @ArrayMaxSize(CORNER_NUMBERS)
    @IsNumber({ allowNaN: false, allowInfinity: false }, { each: true }) @Min(0, { each: true }) @Max(1, { each: true })
    quad: number[];

    @IsOptional() @Matches(/^#[0-9a-f]{6}$/i, { message: 'Warna kertas tidak valid' })
    paper?: string;
}

/** Where the browser found the form's cells on the signed scan. The server checks the numbers again before printing. */
export class SignedFormPositionDto {
    @IsInt() @Min(0) page: number;
    @IsOptional() @ValidateNested() @Type(() => CellPositionDto) number?: CellPositionDto;
    @ValidateNested() @Type(() => CellPositionDto) server: CellPositionDto;
    @ValidateNested() @Type(() => CellPositionDto) username: CellPositionDto;
    @ValidateNested() @Type(() => CellPositionDto) password: CellPositionDto;
    @ValidateNested() @Type(() => CellPositionDto) grantedOn: CellPositionDto;
    @ValidateNested() @Type(() => CellPositionDto) grantedBy: CellPositionDto;
    @ValidateNested() @Type(() => CellPositionDto) signature: CellPositionDto;
}

export type FinalDocumentLayout = 'AUTO' | 'TWO_PAGE';
export const FINAL_DOCUMENT_LAYOUTS: readonly FinalDocumentLayout[] = ['AUTO', 'TWO_PAGE'];

/** What ICT has filled in so far; the preview shows the document as it would be locked, empty fields stay empty. */
export class PreviewFinalDocumentDto {
    /** The signed form: a version of the upload, or the document version a paper signature was imported into. */
    @ValidateIf((o: PreviewFinalDocumentDto) => o.scanVersion === undefined) @IsUUID()
    uploadId?: string;

    @IsOptional() @IsInt() @Min(1)
    scanVersion?: number;

    @IsIn(FINAL_DOCUMENT_LAYOUTS)
    layout: FinalDocumentLayout;

    @IsOptional() @ValidateNested() @Type(() => SignedFormPositionDto)
    position?: SignedFormPositionDto;

    /** True when the paper itself was printed with its number (its QR is readable and belongs to this ticket). */
    @IsOptional() @IsBoolean()
    numberOnPaper?: boolean;

    @IsOptional() @IsString() @MaxLength(FULFILL_FIELD_MAX) @Transform(trim)
    server?: string;

    @IsOptional() @IsString() @MaxLength(FULFILL_FIELD_MAX) @Transform(trim)
    username?: string;

    @IsOptional() @IsString() @MaxLength(FULFILL_FIELD_MAX)
    password?: string;

    @IsOptional() @IsBoolean()
    passwordKept?: boolean;

    @IsOptional() @Matches(DAY, { message: DAY_MESSAGE }) @IsISO8601({ strict: true }, { message: DAY_MESSAGE })
    accessExpiresAt?: string;

    /** End date ICT reads on the paper; only used when an older grant overwrote it (reason PAPER_END_UNKNOWN). */
    @IsOptional() @Matches(DAY, { message: DAY_MESSAGE }) @IsISO8601({ strict: true }, { message: DAY_MESSAGE })
    paperEndDate?: string;

    @ValidateIf((o: PreviewFinalDocumentDto) => Boolean(o.signatureData))
    @IsString() @MaxLength(HARDWARE_TICKET_LIMITS.signatureMaxChars)
    @Matches(PNG_DATA_URL, { message: 'Tanda tangan harus gambar PNG' })
    signatureData?: string;

    @IsOptional() @IsBoolean()
    useSavedSignature?: boolean;

    @IsOptional() @IsIn(['saved', 'draw', 'upload'])
    signatureSource?: 'saved' | 'draw' | 'upload';
}
