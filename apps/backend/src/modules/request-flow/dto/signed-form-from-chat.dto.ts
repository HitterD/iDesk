import { IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { ATTACHMENT_PATH_MAX } from './paper-sign.dto';

/** Multipart fields of the signed-form upload when the form is a file already sent in the ticket's chat. */
export class SignedFormFromChatDto {
    @IsOptional() @IsUUID()
    messageId?: string;

    @IsOptional() @IsString() @IsNotEmpty() @MaxLength(ATTACHMENT_PATH_MAX)
    attachmentPath?: string;
}
