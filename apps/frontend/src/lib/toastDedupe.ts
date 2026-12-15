import { toast } from 'sonner';

/**
 * Error toasts raised by the API interceptor carry a stable id, so the same failure from several
 * concurrent requests shows once. A component that toasts its own error for the same failure right
 * after the interceptor reuses that toast instead of stacking a second one: its text becomes the
 * title and the interceptor's (usually more specific) reason stays as the description.
 */
const MERGE_WINDOW_MS = 1500;

let lastApiToast: { id: string; message: string; at: number } | null = null;

export function apiErrorToastId(message: string): string {
    return `api-error:${message}`;
}

/** Show an error toast from the API layer, deduplicated by its message. */
export function showApiErrorToast(message: string): void {
    const id = apiErrorToastId(message);
    lastApiToast = { id, message, at: Date.now() };
    toast.error(message, { id });
}

type ErrorToastFn = typeof toast.error;
type ErrorToastData = Parameters<ErrorToastFn>[1];

/** Wrap toast.error once at app start-up so component toasts merge with a just-shown API toast. */
export function installToastDedupe(): void {
    const original = toast.error as ErrorToastFn & { __apiDeduped?: boolean };
    if (original.__apiDeduped) return;

    const patched = ((message: Parameters<ErrorToastFn>[0], data?: ErrorToastData) => {
        const recent = lastApiToast;
        if (!data?.id && recent && Date.now() - recent.at < MERGE_WINDOW_MS) {
            lastApiToast = null;
            const sameText = typeof message === 'string' && message === recent.message;
            return original(message, {
                ...data,
                id: recent.id,
                description: data?.description ?? (sameText ? undefined : recent.message),
            });
        }
        return original(message, data);
    }) as ErrorToastFn & { __apiDeduped?: boolean };
    patched.__apiDeduped = true;
    toast.error = patched;
}
