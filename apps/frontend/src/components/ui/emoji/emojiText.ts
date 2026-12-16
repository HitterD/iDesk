/**
 * Pure helpers for emoji in the ticket chat: splitting text into emoji, telling whether a message
 * is one emoji on its own (shown as a sticker), the sticker's motion, and the picker's search index.
 */
import { EMOJI_CATEGORY_SOURCES, EMOJI_KEYWORD_SOURCE } from './emojiCatalog';

/** Longest emoji the server stores (reaction column is varchar(16)); family ZWJ sequences fit. */
export const MAX_EMOJI_LENGTH = 16;
const PICTOGRAPHIC = /\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣/u;

// Intl.Segmenter is ES2022; the app targets ES2020, so it is typed here and feature-checked.
type GraphemeSegmenter = { segment(text: string): Iterable<{ segment: string }> };
type SegmenterConstructor = new (locale: string, options: { granularity: 'grapheme' }) => GraphemeSegmenter;
const Segmenter = (Intl as unknown as { Segmenter?: SegmenterConstructor }).Segmenter;
const segmenter = Segmenter ? new Segmenter('id', { granularity: 'grapheme' }) : null;

/** Splits text into what a reader sees as single characters, so 👍🏽 and 👨‍💻 stay whole. */
export function graphemes(text: string): string[] {
    if (segmenter) return Array.from(segmenter.segment(text), (part) => part.segment);
    return Array.from(text);
}

/** True when the text, ignoring outer spaces, is exactly one emoji (WhatsApp shows those big). */
export function isSingleEmoji(text: string | null | undefined): boolean {
    const trimmed = (text ?? '').trim();
    if (!trimmed || trimmed.length > MAX_EMOJI_LENGTH) return false;
    const parts = graphemes(trimmed);
    return parts.length === 1 && PICTOGRAPHIC.test(parts[0]);
}

export type StickerMotion = 'beat' | 'wiggle' | 'party' | 'shake' | 'float';

const MOTION_GROUPS: ReadonlyArray<[StickerMotion, string]> = [
    ['beat', '❤️🧡💛💚💙💜🖤🤍💖💗💕😍🥰😘'],
    ['wiggle', '👍👏🙏👋🙌💪👌✌️🤝✅'],
    ['party', '🎉🎊🥳🎁🎈🚀🏆✨🔥'],
    ['shake', '😂🤣😆😅😭😱😡🤯'],
];

/** How a sticker moves for a moment when it lands: hearts beat, hands wave, parties pop. */
export function stickerMotion(emoji: string): StickerMotion {
    const sticker = emoji.trim();
    const group = MOTION_GROUPS.find(([, members]) => graphemes(members).includes(sticker));
    return group ? group[0] : 'float';
}

export interface EmojiCategory {
    id: string;
    icon: string;
    label: string;
    list: string[];
}

interface EmojiIndex {
    categories: EmojiCategory[];
    all: string[];
    keywords: Map<string, string>;
    names: Map<string, string>;
}

let index: EmojiIndex | null = null;

const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

function emojiIndex(): EmojiIndex {
    if (index) return index;
    const categories = EMOJI_CATEGORY_SOURCES.map((source) => ({
        id: source.id,
        icon: source.icon,
        label: source.label,
        list: graphemes(source.emoji).filter((part) => part.trim()),
    }));
    const all = [...new Set(categories.flatMap((category) => category.list))];
    const keywords = new Map<string, string>();
    const names = new Map<string, string>();
    EMOJI_KEYWORD_SOURCE.forEach((entry) => {
        const space = entry.indexOf(' ');
        if (space < 1) return;
        const emoji = entry.slice(0, space);
        const words = entry.slice(space + 1);
        keywords.set(emoji, words);
        names.set(emoji, capitalize(words.split(' ')[0]));
    });
    index = { categories, all, keywords, names };
    return index;
}

export const emojiCategories = (): EmojiCategory[] => emojiIndex().categories;

/** Readable name for an emoji (its first Indonesian keyword), or the emoji itself. */
export const emojiName = (emoji: string): string => emojiIndex().names.get(emoji) ?? emoji;

/** Emoji whose Indonesian words contain every word of the query, e.g. "terima kasih" finds 🙏. */
export function searchEmoji(query: string): string[] {
    const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return [];
    const { all, keywords } = emojiIndex();
    return all.filter((emoji) => {
        const haystack = keywords.get(emoji);
        return Boolean(haystack) && words.every((word) => haystack!.includes(word));
    });
}
