import { Transform } from 'class-transformer';
import { IsBoolean, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export const QR_MAX = 200;
export const PAPER_SIGN_REASON_MAX = 500;
export const ATTACHMENT_PATH_MAX = 500;

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** Text fields sent next to the scan (multipart `file`), or naming a file already sent in the ticket's chat. */
export class PaperSignDto {
    /**
     * What the QR on the scanned page reads, as decoded by the browser: `<ticketNumber>/v<N>`. Required for the single-step
     * import; with `allSteps` it is only recorded (a missing or older QR does not block the upload).
     */
    @IsOptional() @IsString() @IsNotEmpty() @MaxLength(QR_MAX) @Transform(trim)
    qr?: string;

    /** Take the signed form from this chat message of the same ticket instead of an uploaded file. */
    @IsOptional() @IsUUID()
    messageId?: string;

    /** The stored path of the attachment in that message (as the message lists it). */
    @IsOptional() @IsString() @IsNotEmpty() @MaxLength(ATTACHMENT_PATH_MAX)
    attachmentPath?: string;

    /**
     * The signed form is final: record every signature still open as paper, in one go ("Selesaikan dengan form ber-TTD").
     * Multipart sends booleans as text.
     */
    @IsOptional() @Transform(({ value }) => value === true || value === 'true') @IsBoolean()
    allSteps?: boolean;

    /** Optional note kept in the ticket's history, e.g. why a form with an older QR is used. */
    @IsOptional() @IsString() @MaxLength(PAPER_SIGN_REASON_MAX) @Transform(trim)
    reason?: string;
}
