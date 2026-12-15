import * as fs from 'fs';
import { FINAL_PDF_DIR } from '../../../request-flow/pdf/final-pdf-store';
import * as path from 'path';
import type { NextFunction, Request, Response } from 'express';
import { TICKET_UPLOAD_DIR, TicketAttachmentAccessService } from '../../services/ticket-attachment-access.service';
import { VIDEO_EXTENSIONS } from '../../../../shared/core/validators/magic-bytes.validator';

/** Shown inline (the chat renders them in <img>/<video>); every other ticket file is forced to download. */
const INLINE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', ...VIDEO_EXTENSIONS]);

type AttachmentAccessChecker = Pick<TicketAttachmentAccessService, 'authenticate' | 'authorize'>;

const isFile = (p: string): boolean => {
    try {
        return fs.statSync(p).isFile();
    } catch {
        return false;
    }
};

/** Path relative to the root with forward slashes, or null when it escapes the root. */
function relativeInside(root: string, target: string): string | null {
    const rel = path.relative(root, target);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    return rel.split(path.sep).join('/');
}

const isTicketPath = (rel: string): boolean =>
    rel.split('/')[0].toLowerCase() === TICKET_UPLOAD_DIR;

/** Folders whose files leave only through their own authorized endpoint (GM-signed e-forms, user signatures), never by URL. */
const PRIVATE_UPLOAD_DIRS = new Set(['eform-approvals', 'ticket-notes', 'request-scans', 'user-signatures', FINAL_PDF_DIR]);
const isPrivatePath = (rel: string): boolean => PRIVATE_UPLOAD_DIRS.has(rel.split('/')[0].toLowerCase());

/** Legacy flat URLs (`/uploads/<file>`) for files that now live in `tickets/<dir>/`. */
function findInTicketDirs(root: string, fileName: string): string | null {
    const ticketsDir = path.join(root, TICKET_UPLOAD_DIR);
    let dirs: string[];
    try {
        dirs = fs.readdirSync(ticketsDir);
    } catch {
        return null;
    }
    const preferred = ['unscoped', ...dirs.filter((d) => d !== 'unscoped')];
    for (const dir of preferred) {
        const candidate = path.join(ticketsDir, dir, fileName);
        if (isFile(candidate)) return candidate;
    }
    return null;
}

/**
 * GET/HEAD handler for `/uploads`. Non-ticket files are served as before. Ticket
 * chat attachments require a signed-in user who can open the ticket, are never
 * left to the static fallbacks (which would skip that check), and are sent with
 * `Content-Disposition: attachment` unless they are plain images or videos.
 */
export function createUploadsFileHandler(uploadRoot: string, access: AttachmentAccessChecker) {
    const root = path.resolve(uploadRoot);

    return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();

        let decoded: string;
        try {
            decoded = decodeURIComponent(req.path).replace(/^[/\\]+/, '');
        } catch {
            res.status(400).send('Bad Request');
            return;
        }
        if (decoded.includes('\0')) {
            res.status(400).send('Bad Request');
            return;
        }

        const target = path.resolve(root, decoded);
        const rel = relativeInside(root, target);
        if (rel === null) {
            res.status(403).send('Forbidden');
            return;
        }
        if (isPrivatePath(rel)) {
            res.status(404).send('Not Found');
            return;
        }

        let filePath: string | null = isFile(target) ? target : null;
        if (!filePath && !rel.includes('/')) filePath = findInTicketDirs(root, rel);

        if (!filePath) {
            // Let the static middlewares answer 404s, but never for ticket paths.
            if (isTicketPath(rel)) {
                res.status(404).send('Not Found');
                return;
            }
            return next();
        }

        const fileRel = relativeInside(root, filePath) ?? '';
        if (!isTicketPath(fileRel)) {
            res.sendFile(filePath);
            return;
        }

        const viewer = access.authenticate(req);
        if (!viewer) {
            res.status(401).send('Unauthorized');
            return;
        }
        try {
            const result = await access.authorize(viewer, fileRel);
            if (!result.ok) {
                res.status(result.status).send(result.status === 403 ? 'Forbidden' : 'Not Found');
                return;
            }
            const fileName = path.basename(filePath);
            if (!INLINE_EXTENSIONS.has(path.extname(fileName).toLowerCase())) {
                res.attachment(result.downloadName ?? fileName);
            }
            res.setHeader('X-Content-Type-Options', 'nosniff');
            // Stored names are unique and never rewritten, so the browser may keep its own copy briefly.
            res.setHeader('Cache-Control', 'private, max-age=300');
            res.sendFile(filePath);
        } catch (error) {
            next(error);
        }
    };
}
