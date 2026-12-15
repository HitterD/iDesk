import { describe, it, expect, vi, beforeEach } from 'vitest';

const error = vi.fn();
vi.mock('sonner', () => ({ toast: { error } }));

describe('toastDedupe', () => {
    beforeEach(() => {
        error.mockClear();
        vi.resetModules();
    });

    it('gives API error toasts a stable id per message', async () => {
        const { showApiErrorToast } = await import('../toastDedupe');
        showApiErrorToast('Server sibuk');
        showApiErrorToast('Server sibuk');
        expect(error).toHaveBeenNthCalledWith(1, 'Server sibuk', { id: 'api-error:Server sibuk' });
        expect(error).toHaveBeenNthCalledWith(2, 'Server sibuk', { id: 'api-error:Server sibuk' });
    });

    it('merges a component toast raised right after an API toast into the same toast', async () => {
        const { showApiErrorToast, installToastDedupe } = await import('../toastDedupe');
        const { toast } = await import('sonner');
        installToastDedupe();
        showApiErrorToast('Tiket sudah ditutup');
        toast.error('Gagal memperbarui tiket');
        expect(error).toHaveBeenLastCalledWith('Gagal memperbarui tiket', {
            id: 'api-error:Tiket sudah ditutup',
            description: 'Tiket sudah ditutup',
        });
        // A later, unrelated toast is left alone.
        toast.error('Lain');
        expect(error).toHaveBeenLastCalledWith('Lain', undefined);
    });
});
