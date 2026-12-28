import { Type } from 'class-transformer';
import {
    ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested,
} from 'class-validator';

const CORNER_NUMBERS = 8;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const DAY_MESSAGE = 'Tanggal berakhir harus berformat YYYY-MM-DD';
const PAPER_QR_MAX = 200;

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

/** Which signed form the final document is made from and how; the preview and the grant take the same fields. */
export class SignedFormChoiceDto {
    /** A version of the signed-form upload. A file from the chat or the computer is stored as one first. */
    @IsOptional() @IsUUID()
    uploadId?: string;

    /** Or the document version a paper signature was imported into. */
    @IsOptional() @IsInt() @Min(1)
    scanVersion?: number;

    /** No signed form: the document is the filled system form. Only for a request on which nobody had to sign. */
    @IsOptional() @IsBoolean()
    systemForm?: boolean;

    @IsOptional() @IsIn(FINAL_DOCUMENT_LAYOUTS)
    layout?: FinalDocumentLayout;

    @IsOptional() @ValidateNested() @Type(() => SignedFormPositionDto)
    position?: SignedFormPositionDto;

    /** What the QR on the paper reads; tells whether its printed number is still the current one. */
    @IsOptional() @IsString() @MaxLength(PAPER_QR_MAX)
    paperQr?: string;

    /** End date ICT reads on the paper ('' = the paper has none); only used when it is not known (PAPER_END_UNKNOWN). */
    @IsOptional() @ValidateIf((o: SignedFormChoiceDto) => o.paperEndDate !== '')
    @Matches(DAY, { message: DAY_MESSAGE }) @IsISO8601({ strict: true }, { message: DAY_MESSAGE })
    paperEndDate?: string;
}
