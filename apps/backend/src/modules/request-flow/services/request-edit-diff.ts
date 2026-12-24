/** Longest value shown per side in the history line; the full values stay on the request. */
const VALUE_MAX = 200;
const EMPTY = '-';

/** One field's value as the history shows it. Objects and lists are joined; secrets never reach here (no credentials). */
export function displayValue(value: unknown): string {
    const text = fullText(value);
    return text.length > VALUE_MAX ? `${text.slice(0, VALUE_MAX - 1)}…` : text;
}

function fullText(value: unknown): string {
    if (value === null || value === undefined || value === '') return EMPTY;
    return Array.isArray(value) ? value.map(fullText).join(', ') : typeof value === 'object' ? JSON.stringify(value) : String(value);
}

/** "Label: before → after" for each pair whose value changed (also past the shown length), in the given order. */
export function diffLines(pairs: ReadonlyArray<readonly [string, unknown, unknown]>): string[] {
    return pairs
        .filter(([, before, after]) => fullText(before) !== fullText(after))
        .map(([label, before, after]) => `${label}: ${displayValue(before)} → ${displayValue(after)}`);
}
