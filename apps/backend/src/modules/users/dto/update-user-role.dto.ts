import { IsEnum, IsOptional, IsUUID } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { UserRole } from '../enums/user-role.enum';

export class UpdateUserRoleDto {
    @ApiProperty({ description: 'New role', enum: UserRole })
    @IsEnum(UserRole)
    role: UserRole;

    @ApiPropertyOptional({ description: 'Preset to use with the new role (undo sends the old one). Omitted: the default preset of the role.' })
    @IsUUID()
    @IsOptional()
    presetId?: string;
}
