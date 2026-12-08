import { IsOptional, IsInt, Min, Max, IsString, IsIn, IsDateString, IsBoolean, IsUUID } from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { toAssignedToIds, toRequesterIds } from '../utils/ticket-person-filter.util';
import { REPORT_TEAMS, type ReportTeam } from '../../reports/utils/report-team-scope.util';

const toBoolean = ({ value }: { value: unknown }) => value === true || value === 'true';

export class PaginationDto {
    @ApiPropertyOptional({ default: 1, minimum: 1 })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    page?: number = 1;

    @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(100)
    limit?: number = 20;

    @ApiPropertyOptional({ description: 'Sort field', default: 'createdAt' })
    @IsOptional()
    @IsString()
    sortBy?: string = 'createdAt';

    @ApiPropertyOptional({ enum: ['ASC', 'DESC'], default: 'DESC' })
    @IsOptional()
    @IsIn(['ASC', 'DESC'])
    sortOrder?: 'ASC' | 'DESC' = 'DESC';

    @ApiPropertyOptional({ description: 'Filter by status (comma-separated TicketStatus values)' })
    @IsOptional()
    @IsString()
    status?: string;

    @ApiPropertyOptional({ description: 'Only overdue tickets' })
    @IsOptional()
    @Transform(({ value }) => value === 'true' || value === true)
    @IsBoolean()
    overdue?: boolean;

    @ApiPropertyOptional({ description: 'Filter by priority' })
    @IsOptional()
    @IsString()
    priority?: string;

    @ApiPropertyOptional({ description: 'Filter by category' })
    @IsOptional()
    @IsString()
    category?: string;

    @ApiPropertyOptional({ enum: ['IT', 'HARDWARE', 'EFORM'], description: 'Tipe tiket: IT biasa, Hardware Request, atau E-Form' })
    @IsOptional()
    @IsIn(['IT', 'HARDWARE', 'EFORM'])
    requestKind?: 'IT' | 'HARDWARE' | 'EFORM';

    @ApiPropertyOptional({ description: 'Filter out specific category' })
    @IsOptional()
    @IsString()
    excludeCategory?: string;

    @ApiPropertyOptional({ description: 'Filter out specific ticket type' })
    @IsOptional()
    @IsString()
    excludeType?: string;

    @ApiPropertyOptional({ description: 'Filter by specific ticket type' })
    @IsOptional()
    @IsString()
    ticketType?: string;

    @ApiPropertyOptional({ description: 'Filter by start date' })
    @IsOptional()
    @IsDateString()
    startDate?: string;

    @ApiPropertyOptional({ description: 'Filter by end date' })
    @IsOptional()
    @IsDateString()
    endDate?: string;

    @ApiPropertyOptional({ description: 'Search in title and description' })
    @IsOptional()
    @IsString()
    search?: string;

    @ApiPropertyOptional({ description: 'Filter Pemohon (user IDs, repeated or comma-separated)', type: [String] })
    @IsOptional()
    @Transform(({ value }) => toRequesterIds(value))
    @IsUUID('all', { each: true })
    requesterIds?: string[];

    @ApiPropertyOptional({ description: "Filter PIC (user IDs and/or 'unassigned')", type: [String] })
    @IsOptional()
    @Transform(({ value }) => toAssignedToIds(value))
    @IsString({ each: true })
    assignedToIds?: string[];

    @ApiPropertyOptional({ description: 'Filter by site ID' })
    @IsOptional()
    @IsString()
    siteId?: string;

    @ApiPropertyOptional({ description: 'Filter by multiple site IDs (ADMIN/MANAGER only)', type: [String] })
    @IsOptional()
    @Transform(({ value }) => {
        // Query params can come as string (single) or array (multiple)
        if (!value) return undefined;
        if (Array.isArray(value)) return value;
        return [value]; // Convert single string to array
    })
    @IsString({ each: true })
    siteIds?: string[];

    @ApiPropertyOptional({ description: 'Only tickets the caller requested or filed, on any team or site' })
    @IsOptional()
    @Transform(({ value }) => value === true || value === 'true')
    @IsBoolean()
    createdByMe?: boolean;

    @ApiPropertyOptional({ description: 'Only tickets assigned to the caller (within their normal list scope)' })
    @IsOptional()
    @Transform(({ value }) => value === true || value === 'true')
    @IsBoolean()
    assignedToMe?: boolean;

    @ApiPropertyOptional({ description: 'ADMIN/MANAGER: list every team, not just the IT Support queue' })
    @IsOptional()
    @Transform(toBoolean)
    @IsBoolean()
    allTeams?: boolean;

    @ApiPropertyOptional({ enum: REPORT_TEAMS, description: 'Only tickets of this team, or ALL_DEV for every developer team' })
    @IsOptional()
    @IsIn(REPORT_TEAMS)
    handlingTeam?: ReportTeam;
}

export interface PaginatedResult<T> {
    data: T[];
    meta: {
        total: number;
        page: number;
        limit: number;
        totalPages: number;
        hasNextPage: boolean;
        hasPrevPage: boolean;
    };
}
/** GET /tickets/queue-stats: which queue, plus the scope filters of its list. */
export class QueueStatsQueryDto {
    @ApiPropertyOptional({ enum: ['it-support', 'all', 'oracle', 'web-dev', 'mobile-dev'] })
    @IsIn(['it-support', 'all', 'oracle', 'web-dev', 'mobile-dev'])
    queue: 'it-support' | 'all' | 'oracle' | 'web-dev' | 'mobile-dev';

    @ApiPropertyOptional({ description: 'Filter by multiple site IDs (cross-site roles only)', type: [String] })
    @IsOptional()
    @Transform(({ value }) => {
        if (!value) return undefined;
        return Array.isArray(value) ? value : [value];
    })
    @IsString({ each: true })
    siteIds?: string[];

    @ApiPropertyOptional()
    @IsOptional()
    @Transform(({ value }) => value === true || value === 'true')
    @IsBoolean()
    createdByMe?: boolean;

    @ApiPropertyOptional()
    @IsOptional()
    @Transform(({ value }) => value === true || value === 'true')
    @IsBoolean()
    assignedToMe?: boolean;

    @ApiPropertyOptional({ enum: REPORT_TEAMS, description: 'Only tickets of this team, or ALL_DEV (queue=all)' })
    @IsOptional()
    @IsIn(REPORT_TEAMS)
    handlingTeam?: ReportTeam;

    @ApiPropertyOptional({ enum: ['IT', 'HARDWARE', 'EFORM'], description: 'Tipe tiket: IT biasa, Hardware Request, atau E-Form' })
    @IsOptional()
    @IsIn(['IT', 'HARDWARE', 'EFORM'])
    requestKind?: 'IT' | 'HARDWARE' | 'EFORM';
}
