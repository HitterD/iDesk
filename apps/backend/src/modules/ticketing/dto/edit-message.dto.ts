import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { Sanitize } from '../../../shared/core/validators/input-sanitizer';
import { IsSafeSheetFormat, SHEET_MESSAGE_MAX_LENGTH } from '../../../shared/core/validators/sheet-format.validator';

/** New text of an edited chat message, quote included (same stored limit as a reply). */
export class EditMessageDto {
    @ApiProperty({ description: 'New message content', maxLength: SHEET_MESSAGE_MAX_LENGTH })
    @IsString()
    @IsNotEmpty()
    @MaxLength(SHEET_MESSAGE_MAX_LENGTH)
    @Sanitize()
    @IsSafeSheetFormat()
    content: string;
}
