import { IsBooleanString, IsOptional, IsInt, Min, Max, IsString, IsIn, MaxLength } from 'class-validator';
import { USER_STATUS_FILTERS, type UserStatusFilter } from '../user-list-search.util';
import { USER_SEGMENTS, type UserSegment } from '../user-list-filter.util';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UserPaginationDto {
    @ApiPropertyOptional({ default: 1, minimum: 1 })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    page?: number = 1;

    @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 200 })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(200)
    limit?: number = 20;

    @ApiPropertyOptional({ description: 'Search by name or email; digits only search by NIK (prefix, leading zeros ignored)' })
    @IsOptional()
    @IsString()
    @MaxLength(100)
    search?: string;

    @ApiPropertyOptional({ description: 'Filter by site code (e.g., SPJ, SMG)' })
    @IsOptional()
    @IsString()
    siteCode?: string;

    @ApiPropertyOptional({ description: 'Filter by role', enum: ['ADMIN', 'AGENT', 'USER', 'AGENT_ADMIN', 'AGENT_OPERATIONAL_SUPPORT', 'AGENT_ORACLE', 'MANAGER'] })
    @IsOptional()
    @IsString()
    role?: string;

    @ApiPropertyOptional({ description: 'Comma-separated roles, e.g. AGENT,AGENT_ORACLE' })
    @IsOptional()
    @IsString()
    @MaxLength(300)
    roles?: string;

    @ApiPropertyOptional({ description: 'Account status; omit for every account', enum: USER_STATUS_FILTERS })
    @IsOptional()
    @IsIn(USER_STATUS_FILTERS)
    status?: UserStatusFilter;

    @ApiPropertyOptional({ description: 'Group of accounts to narrow the list to', enum: USER_SEGMENTS })
    @IsOptional()
    @IsIn(USER_SEGMENTS)
    segment?: UserSegment;

    @ApiPropertyOptional({ description: 'true: add meta.segmentCounts for the same search, site and role' })
    @IsOptional()
    @IsBooleanString()
    withSegmentCounts?: string;

    @ApiPropertyOptional({ description: 'Sort field: fullName, email, createdAt, role, access (most access first), site or lastActiveAt', default: 'fullName' })
    @IsOptional()
    @IsString()
    sortBy?: string = 'fullName';

    @ApiPropertyOptional({ enum: ['ASC', 'DESC'], default: 'ASC' })
    @IsOptional()
    @IsString()
    sortOrder?: 'ASC' | 'DESC' = 'ASC';
}
