import { IsString, IsOptional, IsEnum, IsUUID, IsEmail, IsBoolean, IsIn } from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { UserRole } from '../enums/user-role.enum';
import { EFORM_SIGNER_MODES, type EFormSignerMode } from '../eform-signer-mode';

export class UpdateUserDto {
    @ApiPropertyOptional({ description: 'Email address' })
    @IsEmail()
    @IsOptional()
    email?: string;

    @ApiPropertyOptional({ description: 'Full name' })
    @IsString()
    @IsOptional()
    fullName?: string;

    @ApiPropertyOptional({ description: 'User role', enum: UserRole })
    @IsEnum(UserRole)
    @IsOptional()
    role?: UserRole;

    @ApiPropertyOptional({ description: 'Preset to use when the role changes. Omitted: the default preset of the new role. Ignored when the role stays the same.' })
    @IsUUID()
    @IsOptional()
    presetId?: string;

    @ApiPropertyOptional({ description: 'Employee ID' })
    @IsString()
    @IsOptional()
    employeeId?: string;

    @ApiPropertyOptional({ description: 'Job title' })
    @IsString()
    @IsOptional()
    jobTitle?: string;

    @ApiPropertyOptional({ description: 'Signers required on this user\'s own e-forms', enum: EFORM_SIGNER_MODES })
    @IsIn(EFORM_SIGNER_MODES)
    @IsOptional()
    eformSignerMode?: EFormSignerMode;

    @ApiPropertyOptional({ description: 'Phone number' })
    @IsString()
    @IsOptional()
    phoneNumber?: string;

    @ApiPropertyOptional({ description: 'Department ID' })
    @IsUUID()
    @IsOptional()
    @Transform(({ value }) => (value === '' ? null : value))
    departmentId?: string | null;

    @ApiPropertyOptional({ description: 'Site ID' })
    @IsUUID()
    @IsOptional()
    @Transform(({ value }) => (value === '' ? null : value))
    siteId?: string | null;

    @ApiPropertyOptional({ description: 'Account active status' })
    @IsBoolean()
    @IsOptional()
    isActive?: boolean;
}

