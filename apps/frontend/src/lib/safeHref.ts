/**
 * Allow only http(s), mailto and relative link targets in user-authored content.
 * Returns null for any other scheme (javascript:, data:, vbscript:, ...) so callers render plain text.
 */
export function toSafeHref(raw: string): string | null {
    const href = raw.trim();
    if (!href) return null;
    // Control characters, whitespace and backslashes can hide a scheme or turn "/\host" into "//host".
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001F\u007F\s\\]/.test(href)) return null;
    // Protocol-relative URLs point at another host.
    if (href.startsWith('//')) return null;
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(href)?.[1]?.toLowerCase();
    if (!scheme) return href; // relative: path, ./x, ../x, ?query or #fragment
    return scheme === 'http' || scheme === 'https' || scheme === 'mailto' ? href : null;
}
