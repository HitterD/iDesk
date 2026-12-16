import { IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { REACTION_EMOJIS } from '../services/ticket-message-reaction.service';
import { MAX_REACTION_LENGTH } from '../utils/single-emoji.util';

/** The emoji a person reacts with: any single emoji (the service checks it is exactly one). */
export class ReactMessageDto {
    @ApiProperty({ description: 'Satu emoji', example: REACTION_EMOJIS[0], maxLength: MAX_REACTION_LENGTH })
    @IsString()
    @MaxLength(MAX_REACTION_LENGTH)
    emoji: string;
}
