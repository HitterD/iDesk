import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import type { RequestFlowView } from '../flowTypes';
import { RequestFinalStepModal } from '../RequestFinalStepModal';

vi.mock('@/lib/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { info: vi.fn(), error: vi.fn(), success: vi.fn() } }));
vi.mock('@/stores/useAuth', () => ({ useAuth: () => ({ user: { fullName: 'Rina' } }) }));
vi.mock('../dialogs/GrantAccessContainer', () => ({ GrantAccessContainer: () => <div>layar berikan akses</div> }));
vi.mock('../dialogs/FulfillDialog', () => ({ FulfillDialog: () => <div>dialog lama</div> }));
vi.mock('../dialogs/InstallDoneDialog', () => ({ InstallDoneDialog: () => <div>dialog pemasangan</div> }));
let flow: { data: RequestFlowView | undefined; isLoading: boolean; isError: boolean };
vi.mock('../useRequestFlow', () => ({ useRequestFlow: () => flow, useRequestFlowAction: () => ({ mutateAsync: vi.fn() }), flowCalls: {} }));

const view = (phase: string, over: object = {}) => ({ kind: 'EFORM', phase, revisions: [], eform: { formType: 'VPN', approvalMode: 'IN_APP', signedUploads: [] }, ...over }) as unknown as RequestFlowView;
function open(data: RequestFlowView) {
    flow = { data, isLoading: false, isError: false };
    const onClose = vi.fn();
    const ui = () => <QueryClientProvider client={new QueryClient()}><RequestFinalStepModal ticketId="t" onClose={onClose} /></QueryClientProvider>;
    const { rerender } = render(ui());
    return { onClose, moveTo: (next: RequestFlowView) => act(() => { flow = { ...flow, data: next }; rerender(ui()); }) };
}
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('RequestFinalStepModal (list and kanban)', () => {
    it.each(['appr_mgr', 'appr_gm'])('%s: opens the same "Berikan akses" screen as the ticket page', (phase) => {
        open(view(phase));
        expect(screen.getByText('layar berikan akses')).toBeTruthy();
    });

    it('the screen stays while the request moves on under it (bug 9), and closes without a second notice', () => {
        const { onClose, moveTo } = open(view('appr_gm'));
        moveTo(view('fulfill'));
        expect(screen.getByText('layar berikan akses')).toBeTruthy();
        expect(screen.queryByText('dialog lama')).toBeNull();
        moveTo(view('done'));
        expect(onClose).not.toHaveBeenCalled();
        expect(toast.info).not.toHaveBeenCalled();
    });

    it('signed entirely in the app, Synology NAS and hardware keep their own dialog', () => {
        open(view('fulfill'));
        expect(screen.getByText('dialog lama')).toBeTruthy();
        cleanup();
        open(view('fulfill', { eform: { formType: 'SYNOLOGY_NAS', approvalMode: 'IN_APP' } }));
        expect(screen.getByText('dialog lama')).toBeTruthy();
        cleanup();
        open(view('install', { kind: 'HARDWARE', eform: undefined, hardware: { items: [], assets: [] } }));
        expect(screen.getByText('dialog pemasangan')).toBeTruthy();
    });

    it('a request that cannot be finished yet says what comes first', () => {
        const { onClose } = open(view('review'));
        expect(onClose).toHaveBeenCalled();
        expect(toast.info).toHaveBeenCalledWith('Tinjau permintaan terlebih dahulu');
    });
});
