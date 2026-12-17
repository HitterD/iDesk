import { Transform } from 'class-transformer';
import { IsOptional, IsString, IsUUID, MaxLength, MinLength, ValidateIf } from 'class-validator';

export const APPROVER_TEXT_MAX = 120;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/**
 * One signer picked on the e-form: a registered user (`userId`; name is read from the account, and so is the job
 * title unless the requester edited it) or a person typed by hand (`name` + `jobTitle`, both required, no account).
 */
export class ApproverPickDto {
    @IsOptional() @IsUUID()
    userId?: string;

    @ValidateIf((o: ApproverPickDto) => !o.userId)
    @IsString() @MinLength(2) @MaxLength(APPROVER_TEXT_MAX) @Transform(trim)
    name?: string;

    /**
     * Required for a typed person; optional for a registered user, where it replaces the account's job title.
     * (A typed person's 2-letter minimum is checked in approver-pick.resolver.ts: one ValidateIf rules them all here.)
     */
    @ValidateIf((o: ApproverPickDto) => !o.userId || o.jobTitle !== undefined)
    @IsString() @MaxLength(APPROVER_TEXT_MAX) @Transform(trim)
    jobTitle?: string;
}
