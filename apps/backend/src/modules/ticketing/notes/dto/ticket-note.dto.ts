import { ArrayMaxSize, IsArray, IsInt, IsObject, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator';
import { NOTE_MESSAGE_MAX_LENGTH, NOTE_TITLE_MAX_LENGTH } from '../ticket-note.constants';
import { NoteDocumentNode } from '../entities/ticket-note.entity';
import { IsSafeSheetFormat } from '../../../../shared/core/validators/sheet-format.validator';

export class CreateTicketNoteDto {
    @IsOptional() @IsString() @MaxLength(NOTE_TITLE_MAX_LENGTH) title?: string;
    @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) memberIds: string[] = [];
}

export class RenameTicketNoteDto {
    @IsString() @MaxLength(NOTE_TITLE_MAX_LENGTH, { message: `Judul catatan maksimal ${NOTE_TITLE_MAX_LENGTH} karakter.` }) title: string;
}

export class AddTicketNoteMembersDto {
    @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) userIds: string[];
}

export class TicketNoteSessionDto {
    @IsUUID() sessionId: string;
}

export class SaveTicketNoteDto extends TicketNoteSessionDto {
    @IsInt() @Min(0) expectedVersion: number;
    @IsObject() document: NoteDocumentNode;
}

export class PostTicketNoteMessageDto {
    @IsString() @MaxLength(NOTE_MESSAGE_MAX_LENGTH, { message: `Pesan maksimal ${NOTE_MESSAGE_MAX_LENGTH} karakter. Pecah tabel besar menjadi beberapa pesan.` }) @IsSafeSheetFormat() content: string;
    @IsUUID() clientRequestId: string;
    @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) mentionedUserIds: string[] = [];
    @IsArray() @ArrayMaxSize(5) @IsUUID('all', { each: true }) attachmentIds: string[] = [];
}

export class TicketNoteSolutionDto {
    @IsOptional() @IsUUID() messageId: string | null;
}

export class TicketNoteReadDto {
    @IsInt() @Min(0) throughSequence: number;
}

export class ShareTicketNoteMessageDto {
    @IsUUID() messageId: string;
    @IsUUID() clientRequestId: string;
}
