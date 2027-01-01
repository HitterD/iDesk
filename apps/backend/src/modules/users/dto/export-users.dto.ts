import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { UserPaginationDto } from './user-pagination.dto';

export const USER_EXPORT_FORMATS = ['csv', 'xlsx'] as const;
export type UserExportFormat = (typeof USER_EXPORT_FORMATS)[number];

/** Checked rows come from a list of at most 200 per page, collected over several pages. */
const MAX_EXPORT_IDS = 2000;

/** The list filters, so the file holds what the list shows. Without any of them: every account, as before. */
export class ExportUsersQueryDto extends OmitType(UserPaginationDto, ['page', 'limit', 'siteCode', 'sortBy', 'sortOrder', 'withSegmentCounts'] as const) {
    @ApiPropertyOptional({ enum: USER_EXPORT_FORMATS, default: 'csv' })
    @IsOptional()
    @IsIn(USER_EXPORT_FORMATS)
    format?: UserExportFormat;

    @ApiPropertyOptional({ description: 'Site code, or ALL', default: 'ALL' })
    @IsOptional()
    @IsString()
    site?: string;

    @ApiPropertyOptional({ description: 'Comma-separated columns; omit for every column' })
    @IsOptional()
    @IsString()
    @MaxLength(300)
    fields?: string;
}

export class ExportSelectedUsersDto {
    @ApiPropertyOptional({ enum: USER_EXPORT_FORMATS, default: 'csv' })
    @IsOptional()
    @IsIn(USER_EXPORT_FORMATS)
    format?: UserExportFormat;

    @ApiPropertyOptional({ description: 'Comma-separated columns; omit for every column' })
    @IsOptional()
    @IsString()
    @MaxLength(300)
    fields?: string;

    @ApiProperty({ type: [String] })
    @IsArray()
    @ArrayNotEmpty()
    @ArrayMaxSize(MAX_EXPORT_IDS)
    @IsUUID(undefined, { each: true })
    userIds: string[];
}
