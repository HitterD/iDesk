import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, Length, Matches, MaxLength, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { HARDWARE_TICKET_LIMITS, PNG_DATA_URL } from './create-hardware-ticket.dto';

export const ASSET_CODE_MIN = 4;
export const ASSET_CODE_MAX = 128;
export const PHOTO_URL_MAX = 500;
export const INSTALL_NOTE_MIN = 5;
export const INSTALL_NOTE_MAX = 2000;
/** Handover photo must point to an uploaded image under `/uploads/` (no traversal or external links). */
export const PHOTO_URL = /^\/uploads\/(?!.*\.\.)[A-Za-z0-9/_-]+\.(?:jpe?g|png|gif|webp)$/i;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const trimToUndefined = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || undefined : value);

/** The asset code (barcode / serial) of one installed unit. */
export class InstallAssetDto {
    @IsUUID()
    itemId: string;

    @Transform(trim) @IsString() @Length(ASSET_CODE_MIN, ASSET_CODE_MAX)
    @Matches(/^[A-Za-z0-9_-]+$/, { message: 'Kode aset hanya boleh huruf, angka, - dan _' })
    code: string;
}

/** The technician's report: one asset code per unit, a handover photo and the technician's signature. */
export class InstallDoneDto {
    /** Empty only for a redo where every unit already has its asset; the service refuses an empty list on a first report. */
    @IsArray() @ArrayMaxSize(HARDWARE_TICKET_LIMITS.itemsMax * HARDWARE_TICKET_LIMITS.quantityMax)
    @ValidateNested({ each: true }) @Type(() => InstallAssetDto)
    assets: InstallAssetDto[];

    @ValidateIf((o: InstallDoneDto) => Boolean(o.signatureData) || (!o.useSavedSignature && !o.withoutRequester))
    @IsString()
    @MaxLength(HARDWARE_TICKET_LIMITS.signatureMaxChars)
    @Matches(PNG_DATA_URL, { message: 'Tanda tangan harus gambar PNG' })
    signatureData?: string;

    /** Units the technician reports as having no asset code (case, IP phone...). Refused for laptop, desktop, monitor and network units. */
    @IsOptional() @IsArray() @ArrayMaxSize(HARDWARE_TICKET_LIMITS.itemsMax * HARDWARE_TICKET_LIMITS.quantityMax) @IsUUID('all', { each: true })
    noAssetItemIds?: string[];

    @IsOptional()
    @IsBoolean()
    useSavedSignature?: boolean;

    @IsOptional()
    @IsIn(['saved', 'draw', 'upload'])
    signatureSource?: 'saved' | 'draw' | 'upload';

    @IsOptional()
    @IsBoolean()
    saveForNext?: boolean;

    /** Sent when an agent picked "Resolved" on a normal install: requester confirmation is skipped. Ignored on direct handover. */
    @IsOptional()
    @IsBoolean()
    complete?: boolean;

    /** Sent when ICT resolves at a requester-waiting stage (schedule / unstarted confirmed schedule) without requester response. */
    @IsOptional()
    @IsBoolean()
    withoutRequester?: boolean;

    @Transform(trim)
    @ValidateIf((o: InstallDoneDto) => Boolean(o.withoutRequester) || (typeof o.notes === 'string' && o.notes.length > 0))
    @IsString({ message: 'Keterangan penyelesaian wajib diisi' })
    @MinLength(INSTALL_NOTE_MIN, { message: `Keterangan penyelesaian minimal ${INSTALL_NOTE_MIN} karakter` })
    @MaxLength(INSTALL_NOTE_MAX)
    notes?: string;

    @Transform(trimToUndefined)
    @ValidateIf((o: InstallDoneDto) => o.photoUrl !== undefined || !o.withoutRequester)
    @IsNotEmpty({ message: 'Foto serah terima wajib diunggah' })
    @IsString()
    @MaxLength(PHOTO_URL_MAX)
    @Matches(PHOTO_URL, { message: 'Foto harus berupa berkas gambar unggahan di /uploads (.jpg, .png, .webp, .gif)' })
    photoUrl?: string;
}
