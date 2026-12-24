import { BadRequestException } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'path';
import type { EntityManager } from 'typeorm';
import { TicketMessage } from '../../ticketing/entities/ticket-message.entity';
import { UPLOAD_ROOT } from '../../ticketing/presentation/interceptors/attachment-upload.interceptor';
import { validateFileMagicBytes } from '../../../shared/core/validators/magic-bytes.validator';

export const CHAT_FILE_MESSAGES = {
    missing: 'Lampiran chat tidak ditemukan di tiket ini. Pilih berkas lain atau unggah dari komputer.',
    invalid: 'Berkas harus PDF, JPG, atau PNG yang valid (maks. 10 MB)',
} as const;

export interface ChatAttachment {
    /** Absolute path of the chat's own copy (never moved or changed). */
    diskPath: string;
    /** The name the sender gave the file. */
    name: string;
    senderName: string;
    size: number;
    /** Sent in an internal note, which the requester cannot see. */
    internal: boolean;
}

/** Stored chat paths look like `/uploads/tickets/<ticket>/<file>` (older rows may carry an API prefix or host). */
const UPLOAD_PREFIX = /^(https?:\/\/[^/]+)?(\/api)?(\/v1)?\/uploads\//i;

/**
 * A file sent in the ticket's chat, picked by message and stored path: same ticket, not deleted, not a system card, kept
 * under the ticket upload folder, with an allowed extension, size and content. Throws a plain 400 otherwise.
 */
export async function loadChatAttachment(
    manager: Pick<EntityManager, 'findOne'>,
    ticketId: string,
    messageId: string | undefined,
    attachmentPath: string | undefined,
    allowed: { extensions: readonly string[]; maxBytes: number },
): Promise<ChatAttachment> {
    if (!messageId || !attachmentPath || !isUUID(messageId)) throw new BadRequestException(CHAT_FILE_MESSAGES.missing);
    const message = await manager.findOne(TicketMessage, { where: { id: messageId, ticketId }, relations: ['sender'] });
    if (!message || message.deletedAt || message.isSystemMessage || !(message.attachments ?? []).includes(attachmentPath)) {
        throw new BadRequestException(CHAT_FILE_MESSAGES.missing);
    }
    const clean = attachmentPath.split(/[?#]/)[0];
    const ext = extname(clean).toLowerCase();
    if (!allowed.extensions.includes(ext)) throw new BadRequestException(CHAT_FILE_MESSAGES.invalid);
    const root = resolve(UPLOAD_ROOT);
    const diskPath = resolve(root, clean.replace(UPLOAD_PREFIX, '').replace(/^\/+/, ''));
    const inside = relative(root, diskPath);
    if (!inside || inside.startsWith('..') || isAbsolute(inside) || inside.split(sep)[0].toLowerCase() !== 'tickets') {
        throw new BadRequestException(CHAT_FILE_MESSAGES.missing);
    }
    const stat = await fs.stat(diskPath).catch(() => null);
    if (!stat?.isFile()) throw new BadRequestException(CHAT_FILE_MESSAGES.missing);
    if (stat.size > allowed.maxBytes) throw new BadRequestException(CHAT_FILE_MESSAGES.invalid);
    if (!validateFileMagicBytes({ originalname: `file${ext}`, path: diskPath, size: stat.size } as Express.Multer.File)) {
        throw new BadRequestException(CHAT_FILE_MESSAGES.invalid);
    }
    const info = message.attachmentInfo?.find((row) => row.path === attachmentPath);
    return { diskPath, name: info?.name || basename(clean), senderName: message.sender?.fullName ?? 'pengirim', size: stat.size, internal: Boolean(message.isInternal) };
}

/** Copies the chat's file into `targetDir` under a fresh name (the chat keeps its own copy) and returns that name. */
export async function copyChatAttachment(source: ChatAttachment, targetDir: string): Promise<string> {
    await fs.mkdir(targetDir, { recursive: true });
    const name = `${randomUUID()}${extname(source.diskPath).toLowerCase()}`;
    await fs.copyFile(source.diskPath, join(targetDir, name));
    return name;
}
