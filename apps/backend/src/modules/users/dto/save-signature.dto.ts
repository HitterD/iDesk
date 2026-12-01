import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class SaveSignatureDto {
    @IsOptional()
    @IsString()
    @MaxLength(3 * 1024 * 1024)
    dataUrl?: string;

    @IsOptional()
    @Transform(({ value }) => value === true || value === 'true')
    @IsBoolean()
    keepOriginal?: boolean;
}
