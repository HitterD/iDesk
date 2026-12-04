/** Longest value shown per side in the history line; the full values stay on the request. */
const VALUE_MAX = 200;
const EMPTY = '-';

/** One field's value as the history shows it. Objects and lists are joined; secrets never reach here (no credentials). */
export function displayValue(value: unknown): string {
    if (value === null || value === undefined || value === '') return EMPTY;
    const text = Array.isArray(value) ? value.map(displayValue).join(', ') : typeof value === 'object' ? JSON.stringify(value) : String(value);
    return text.length > VALUE_MAX ? `${text.slice(0, VALUE_MAX - 1)}…` : text;
}

/** "Label: before → after" for each pair whose shown value changed, in the given order. */
export function diffLines(pairs: ReadonlyArray<readonly [string, unknown, unknown]>): string[] {
    return pairs
        .map(([label, before, after]) => [label, displayValue(before), displayValue(after)] as const)
        .filter(([, before, after]) => before !== after)
        .map(([label, before, after]) => `${label}: ${before} → ${after}`);
}
