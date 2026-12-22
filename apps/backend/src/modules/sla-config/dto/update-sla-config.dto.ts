import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

/** 60 days in minutes: far beyond any real target, but stops typos like an extra zero run of digits. */
export const MAX_TARGET_MINUTES = 60 * 24 * 60;

export class UpdateSlaConfigDto {
    @ApiPropertyOptional({ description: 'Resolution target in minutes' })
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(MAX_TARGET_MINUTES)
    resolutionTimeMinutes?: number;

    @ApiPropertyOptional({ description: 'First response target in minutes' })
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(MAX_TARGET_MINUTES)
    responseTimeMinutes?: number;

    @ApiPropertyOptional({ description: 'Count business hours only (false = 24/7)' })
    @IsOptional()
    @IsBoolean()
    businessHoursOnly?: boolean;
}
