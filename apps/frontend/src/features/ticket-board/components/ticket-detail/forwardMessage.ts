/**
 * Forwarding a chat message into other tickets. A forward is stored as plain text, so it still reads
 * well in email and the Telegram/WhatsApp bridges:
 *
 *   ↪ Diteruskan dari #TKT-2412 · Dewi Lestari
 *   > the original text, one "> " line per line
 *
 *   @mentions and an optional note from the person who forwarded it
 */
import { isSingleEmoji } from '@/components/ui/emoji/emojiText';
import { quotableText } from './messageThread';

const FORWARD_MARK = '↪';
const FORWARD_LEAD = `${FORWARD_MARK} Diteruskan dari `;
const QUOTE_LINE = '> ';
const FORWARD_PATTERN = /^↪ Diteruskan dari ([^\r\n]+)\r?\n((?:>[^\r\n]*(?:\r?\n|$))+)(?:\r?\n([\s\S]*))?$/;
/** Tickets a message can be forwarded to at once (each one is its own reply on the server). */
export const MAX_FORWARD_TARGETS = 5;
/** People who can be @mentioned in one forward. */
export const MAX_FORWARD_MENTIONS = 10;

export interface ParsedForward {
    /** "#TKT-2412 · Dewi Lestari": where the message came from and who wrote it. */
    origin: string;
    text: string;
    note: string;
}

export function parseForward(content: string | null | undefined): ParsedForward | null {
    if (!content || !content.startsWith(FORWARD_LEAD)) return null;
    const match = content.match(FORWARD_PATTERN);
    if (!match) return null;
    const [, origin, quoted, note = ''] = match;
    const text = quoted.replace(/\r?\n$/, '').split(/\r?\n/).map((line) => line.replace(/^> ?/, '')).join('\n');
    return { origin: origin.trim(), text, note: note.trim() };
}

/** The words that travel when a message is forwarded: a reply drops its quote, a forward keeps its text. */
export function forwardableText(content: string | null | undefined): string {
    const forwarded = parseForward(content);
    return forwarded ? forwarded.text : quotableText(content);
}

export function buildForwardContent({ text, sourceLabel, senderName, note, mentionNames = [] }: {
    text: string;
    sourceLabel: string;
    senderName: string;
    note?: string;
    /** People to @mention in the target ticket; their names open the note so they are notified. */
    mentionNames?: string[];
}): string {
    const body = text.trim();
    const mentions = mentionNames.map((name) => `@${name}`).join(' ');
    const tailText = [mentions, note?.trim() ?? ''].filter(Boolean).join(' ');
    // A sticker stays a sticker: one emoji on its own, without the forward header.
    if (isSingleEmoji(body) && !tailText) return body;
    const quoted = body.split(/\r?\n/).map((line) => `${QUOTE_LINE}${line}`).join('\n');
    const head = `${FORWARD_LEAD}${sourceLabel} · ${senderName}`;
    const tail = tailText ? `\n\n${tailText}` : '';
    return `${head}\n${quoted}${tail}`;
}
