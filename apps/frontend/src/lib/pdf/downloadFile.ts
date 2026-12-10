/** The file name from a `Content-Disposition` header (RFC 5987 `filename*` first, then `filename`); null when absent. */
export function fileNameFromDisposition(header: string | null | undefined): string | null {
    if (!header) return null;
    const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(header);
    if (star) {
        try { return decodeURIComponent(star[1].trim()); } catch { /* fall through to the plain form */ }
    }
    const plain = /filename\s*=\s*"?([^";]+)"?/.exec(header);
    return plain ? plain[1].trim() : null;
}

/** Axios response headers are case-insensitive objects (or AxiosHeaders); read one defensively. */
export function headerOf(headers: unknown, name: string): string | undefined {
    if (!headers || typeof headers !== 'object') return undefined;
    const bag = headers as { get?: (key: string) => unknown } & Record<string, unknown>;
    const value = typeof bag.get === 'function' ? bag.get(name) : bag[name] ?? bag[name.toLowerCase()];
    return typeof value === 'string' ? value : undefined;
}

const REVOKE_DELAY_MS = 60_000;

/** Saves `data` under `fileName` with a real `<a download>`: no new tab, no dependency on a browser PDF plugin. */
export function saveBlobAs(data: BlobPart, fileName: string, type = 'application/pdf'): void {
    const blob = data instanceof Blob && data.type === type ? data : new Blob([data], { type });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}

/** Saves an axios blob response under the server's `Content-Disposition` name, else `fallbackName`. */
export function saveResponse(response: { data: unknown; headers?: unknown }, fallbackName: string, type = 'application/pdf'): string {
    const name = fileNameFromDisposition(headerOf(response.headers, 'content-disposition')) ?? fallbackName;
    saveBlobAs(response.data as BlobPart, name, type);
    return name;
}

const RANDOM_BASENAME = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,}|\d{10,}(?:-\d+)?|[A-Za-z0-9_-]{20,})$/i;

/** True for stored names that carry no meaning (uuid, long hex, timestamps): they should not be shown to people. */
export function isRandomFileName(fileName: string): boolean {
    const dot = fileName.lastIndexOf('.');
    return RANDOM_BASENAME.test(dot > 0 ? fileName.slice(0, dot) : fileName);
}

/** The name to show and save an attachment under: its own name when meaningful, else `<label>-<n>.<ext>`. */
export function readableFileName(fileName: string, label: string, index: number): string {
    if (fileName && !isRandomFileName(fileName)) return fileName;
    const dot = fileName.lastIndexOf('.');
    const ext = dot > 0 ? fileName.slice(dot) : '.pdf';
    return `${label}-${index + 1}${ext}`;
}

/** Fetches `url` and saves it under `fileName` with a real download (no new tab, no plugin). Throws on a failed fetch. */
export async function saveUrlAs(url: string, fileName: string, type = 'application/pdf'): Promise<void> {
    const response = await fetch(url, { credentials: 'include' });
    if (!response.ok) throw new Error(`Unduhan gagal (${response.status})`);
    saveBlobAs(await response.blob(), fileName, type);
}
