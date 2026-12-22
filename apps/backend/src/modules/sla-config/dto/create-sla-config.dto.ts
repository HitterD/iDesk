import { ApiProperty, OmitType } from '@nestjs/swagger';
import { IsInt, IsNotEmpty, IsString, Max, MaxLength, Min } from 'class-validator';
import { MAX_TARGET_MINUTES, UpdateSlaConfigDto } from './update-sla-config.dto';

const MAX_PRIORITY_LENGTH = 50;

export class CreateSlaConfigDto extends OmitType(UpdateSlaConfigDto, ['resolutionTimeMinutes'] as const) {
    @ApiProperty({ description: 'Priority code; stored in upper case' })
    @IsString()
    @IsNotEmpty()
    @MaxLength(MAX_PRIORITY_LENGTH)
    priority: string;

    @ApiProperty({ description: 'Resolution target in minutes' })
    @IsInt()
    @Min(1)
    @Max(MAX_TARGET_MINUTES)
    resolutionTimeMinutes: number;
}
