import { ISendMailOptions } from '@nestjs-modules/mailer';

/**
 * A queued mail is stored in Redis as JSON, which turns a Buffer into `{ type: 'Buffer', data: [...] }`
 * that nodemailer cannot send. Attachment bytes therefore travel as base64, which nodemailer decodes.
 */
export function toQueuedMail(options: ISendMailOptions): ISendMailOptions {
    if (!options.attachments?.some((a) => a.content instanceof Uint8Array)) return options;
    return {
        ...options,
        attachments: options.attachments.map((a) =>
            a.content instanceof Uint8Array ? { ...a, content: Buffer.from(a.content).toString('base64'), encoding: 'base64' } : a,
        ),
    };
}

/**
 * True for a job queued before attachments travelled as base64. None of those ever left the server,
 * and the report in them is stale by now, so they must not go out on their own after a deploy.
 */
export function hasLegacyBufferAttachment(options: ISendMailOptions): boolean {
    return !!options.attachments?.some((a) => (a.content as { type?: unknown } | undefined)?.type === 'Buffer');
}
