import { IsEnum, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { ActionItemEntityType } from './action-item.dto';

export class SnoozeActionItemDto {
    @ApiProperty({ enum: ActionItemEntityType })
    @IsEnum(ActionItemEntityType)
    entityType: ActionItemEntityType;

    @ApiProperty()
    @IsString()
    entityId: string;

    @ApiProperty({ enum: ['30m', '2h', 'tomorrow'] })
    @IsEnum(['30m', '2h', 'tomorrow'])
    duration: '30m' | '2h' | 'tomorrow';
}

export class UnsnoozeActionItemDto {
    @ApiProperty({ enum: ActionItemEntityType })
    @IsEnum(ActionItemEntityType)
    entityType: ActionItemEntityType;

    @ApiProperty()
    @IsString()
    entityId: string;
}

/** An action item opened from the panel, by its item id (e.g. `tkt-sla-<ticket id>`). */
export class OpenActionItemDto {
    @ApiProperty({ enum: ActionItemEntityType })
    @IsEnum(ActionItemEntityType)
    entityType: ActionItemEntityType;

    @ApiProperty()
    @IsString()
    @MaxLength(120)
    itemId: string;
}
