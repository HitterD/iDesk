import { IsBoolean, IsEnum, IsISO8601, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { Transform } from 'class-transformer';
import { TicketStatus, TicketPriority, RESOLUTION_NOTE_MAX_LENGTH, RESOLUTION_NOTE_MIN_LENGTH, VENDOR_NOTE_MAX_LENGTH } from '../entities/ticket.entity';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Sanitize } from '../../../shared/core/validators/input-sanitizer';
import { TICKET_CANCEL_NOTE_MAX_LENGTH, TicketCancelReasonCode } from '../ticket-cancel.constants';

export class UpdateTicketDto {
    @ApiPropertyOptional({ enum: TicketStatus })
    @IsOptional()
    @IsEnum(TicketStatus)
    status?: TicketStatus;

    @ApiPropertyOptional({ enum: TicketPriority })
    @IsOptional()
    @IsEnum(TicketPriority)
    priority?: TicketPriority;

    @ApiPropertyOptional({ maxLength: 100 })
    @IsOptional()
    @IsString()
    @MaxLength(100)
    @Sanitize({ removeHtml: true })
    category?: string;

    @ApiPropertyOptional({ maxLength: 100 })
    @IsOptional()
    @IsString()
    @MaxLength(100)
    @Sanitize({ removeHtml: true })
    device?: string;

    @ApiPropertyOptional()
    @IsOptional()
    @IsUUID()
    assigneeId?: string;
}

export class UpdateTicketStatusDto {
    @ApiProperty({ enum: TicketStatus })
    @IsEnum(TicketStatus)
    status: TicketStatus;

    @ApiPropertyOptional({ description: 'Confirm taking the ticket over from its current PIC (requires reason)' })
    @IsOptional()
    @IsBoolean()
    takeover?: boolean;

    @ApiPropertyOptional({ description: 'ADMIN/MANAGER only: change status but keep the current PIC' })
    @IsOptional()
    @IsBoolean()
    keepAssignee?: boolean;

    @ApiPropertyOptional({ maxLength: 500 })
    @IsOptional()
    @IsString()
    @MaxLength(500)
    @Sanitize({ removeHtml: true })
    reason?: string;

    @ApiPropertyOptional({ description: 'WAITING_VENDOR only: agreed vendor visit time (ISO). Defaults to next Thursday 09:00 WIB.' })
    @IsOptional()
    @IsISO8601()
    vendorVisitAt?: string;

    @ApiPropertyOptional({ description: 'WAITING_VENDOR only: what the ticket waits on (e.g. "Menunggu spare part")', maxLength: VENDOR_NOTE_MAX_LENGTH })
    @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
    @ValidateIf((o: UpdateTicketStatusDto) => o.status === TicketStatus.WAITING_VENDOR || (typeof o.vendorNote === 'string' && o.vendorNote.length > 0))
    @IsString({ message: 'Catatan vendor wajib diisi' })
    @IsNotEmpty({ message: 'Catatan vendor wajib diisi' })
    @Matches(/\S/, { message: 'Catatan vendor wajib diisi' })
    @MaxLength(VENDOR_NOTE_MAX_LENGTH)
    @Sanitize({ removeHtml: true })
    vendorNote?: string;

    @ApiPropertyOptional({ description: `RESOLVED only: short summary of how the issue was resolved (min ${RESOLUTION_NOTE_MIN_LENGTH} chars)`, maxLength: RESOLUTION_NOTE_MAX_LENGTH })
    @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
    @ValidateIf((o: UpdateTicketStatusDto) => o.status === TicketStatus.RESOLVED || (typeof o.resolutionNote === 'string' && o.resolutionNote.length > 0))
    @IsString({ message: 'Catatan resolusi wajib diisi' })
    @MinLength(RESOLUTION_NOTE_MIN_LENGTH, { message: `Catatan resolusi minimal ${RESOLUTION_NOTE_MIN_LENGTH} karakter` })
    @MaxLength(RESOLUTION_NOTE_MAX_LENGTH)
    @Sanitize({ removeHtml: true })
    resolutionNote?: string;
}

export class UpdateVendorVisitDto {
    @ApiProperty({ description: 'Agreed vendor visit time (ISO 8601)' })
    @IsISO8601()
    vendorVisitAt: string;

    @ApiPropertyOptional({ description: 'New vendor note; omit to keep the current one', maxLength: VENDOR_NOTE_MAX_LENGTH })
    @IsOptional()
    @IsString()
    @MaxLength(VENDOR_NOTE_MAX_LENGTH)
    @Sanitize({ removeHtml: true })
    vendorNote?: string;
}

export class UpdateTicketPriorityDto {
    @ApiProperty({ enum: TicketPriority })
    @IsEnum(TicketPriority)
    priority: TicketPriority;
}

export class UpdateTicketCategoryDto {
    @ApiProperty()
    @IsString()
    category: string;
}

export class UpdateTicketDeviceDto {
    @ApiProperty()
    @IsString()
    device: string;
}

export class AssignTicketDto {
    @ApiPropertyOptional()
    @IsOptional()
    @IsString()
    assigneeId?: string;

    @ApiPropertyOptional({ maxLength: 500 })
    @IsOptional()
    @IsString()
    @MaxLength(500)
    @Sanitize({ removeHtml: true })
    reason?: string;
}

export class CancelTicketDto {
    @ApiProperty({ enum: TicketCancelReasonCode })
    @IsEnum(TicketCancelReasonCode, { message: 'Pilih alasan pembatalan' })
    reasonCode: TicketCancelReasonCode;

    /** Free-text note; required for OTHER (checked in TicketUpdateService.cancelTicket). */
    @ApiPropertyOptional({ maxLength: TICKET_CANCEL_NOTE_MAX_LENGTH })
    @IsOptional()
    @IsString()
    @MaxLength(TICKET_CANCEL_NOTE_MAX_LENGTH)
    @Sanitize({ removeHtml: true })
    reason?: string;
}
