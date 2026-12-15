import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsEnum, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TicketStatus, TicketPriority, RESOLUTION_NOTE_MAX_LENGTH, RESOLUTION_NOTE_MIN_LENGTH, VENDOR_NOTE_MAX_LENGTH } from '../entities/ticket.entity';
import { Sanitize } from '../../../shared/core/validators/input-sanitizer';

export class BulkUpdateTicketsDto {
    @ApiProperty({ type: [String], description: 'Array of ticket IDs to update' })
    @IsArray()
    @IsUUID(4, { each: true })
    @ArrayMaxSize(100, { message: 'At most 100 tickets per bulk request' })
    @ArrayUnique({ message: 'Duplicate ticket IDs are not allowed' })
    @Type(() => String)
    ticketIds: string[];

    @ApiPropertyOptional({ enum: TicketStatus })
    @IsOptional()
    @IsEnum(TicketStatus)
    status?: TicketStatus;

    @ApiPropertyOptional({ enum: TicketPriority })
    @IsOptional()
    @IsEnum(TicketPriority)
    priority?: TicketPriority;

    @ApiPropertyOptional()
    @IsOptional()
    @IsUUID()
    assigneeId?: string;

    @ApiPropertyOptional()
    @IsOptional()
    @IsString()
    category?: string;

    @ApiPropertyOptional({ maxLength: 500 })
    @IsOptional()
    @IsString()
    @MaxLength(500)
    @Sanitize({ removeHtml: true })
    reason?: string;

    @ApiPropertyOptional({ description: 'Confirm taking over tickets owned by another PIC (requires reason)' })
    @IsOptional()
    @IsBoolean()
    takeover?: boolean;

    @ApiPropertyOptional({ description: 'ADMIN/MANAGER only: change status but keep the current PICs' })
    @IsOptional()
    @IsBoolean()
    keepAssignee?: boolean;

    @ApiPropertyOptional({ description: 'WAITING_VENDOR only: vendor waiting note', maxLength: VENDOR_NOTE_MAX_LENGTH })
    @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
    @ValidateIf((o: BulkUpdateTicketsDto) => o.status === TicketStatus.WAITING_VENDOR || (typeof o.vendorNote === 'string' && o.vendorNote.length > 0))
    @IsString({ message: 'Catatan vendor wajib diisi' })
    @IsNotEmpty({ message: 'Catatan vendor wajib diisi' })
    @Matches(/\S/, { message: 'Catatan vendor wajib diisi' })
    @MaxLength(VENDOR_NOTE_MAX_LENGTH)
    @Sanitize({ removeHtml: true })
    vendorNote?: string;

    @ApiPropertyOptional({ description: `RESOLVED only: resolution summary (min ${RESOLUTION_NOTE_MIN_LENGTH} chars)`, maxLength: RESOLUTION_NOTE_MAX_LENGTH })
    @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
    @ValidateIf((o: BulkUpdateTicketsDto) => o.status === TicketStatus.RESOLVED || (typeof o.resolutionNote === 'string' && o.resolutionNote.length > 0))
    @IsString({ message: 'Catatan resolusi wajib diisi' })
    @MinLength(RESOLUTION_NOTE_MIN_LENGTH, { message: `Catatan resolusi minimal ${RESOLUTION_NOTE_MIN_LENGTH} karakter` })
    @MaxLength(RESOLUTION_NOTE_MAX_LENGTH)
    @Sanitize({ removeHtml: true })
    resolutionNote?: string;
}

export class BulkDeleteTicketsDto {
    @ApiProperty({ type: [String], description: 'Array of ticket IDs to delete' })
    @IsArray()
    @IsUUID(4, { each: true })
    @ArrayMaxSize(100, { message: 'At most 100 tickets per bulk request' })
    @ArrayUnique({ message: 'Duplicate ticket IDs are not allowed' })
    @Type(() => String)
    ticketIds: string[];
}
