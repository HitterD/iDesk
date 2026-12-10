/** Class on `<html>` that switches every Christmas rule in `christmas.css` on. */
export const XMAS_CLASS = 'theme-xmas';

/** JS `Date#getMonth()` index of December. */
const DECEMBER = 11;

/**
 * The Christmas look runs every year from 1 Dec 00:00:00 to 31 Dec 23:59:59, local time.
 * 30 Nov and 1 Jan are ordinary days. No manual toggle exists: the calendar alone decides.
 */
export function isChristmasSeason(date: Date = new Date()): boolean {
    return date.getMonth() === DECEMBER;
}
