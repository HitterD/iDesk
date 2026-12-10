import { Transform } from 'class-transformer';
import { IsOptional, IsString, IsUUID, MaxLength, MinLength, ValidateIf } from 'class-validator';

export const APPROVER_TEXT_MAX = 120;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/**
 * One signer picked on the e-form: a registered user (`userId`, name and job title are read from the account) or a
 * person typed by hand (`name` + `jobTitle`, both required, no account).
 */
export class ApproverPickDto {
    @IsOptional() @IsUUID()
    userId?: string;

    @ValidateIf((o: ApproverPickDto) => !o.userId)
    @IsString() @MinLength(2) @MaxLength(APPROVER_TEXT_MAX) @Transform(trim)
    name?: string;

    @ValidateIf((o: ApproverPickDto) => !o.userId)
    @IsString() @MinLength(2) @MaxLength(APPROVER_TEXT_MAX) @Transform(trim)
    jobTitle?: string;
}
