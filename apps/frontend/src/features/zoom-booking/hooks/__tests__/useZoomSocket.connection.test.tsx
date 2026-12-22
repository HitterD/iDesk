import type { ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Manager, Socket } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// The real socket.io-client: the bug lived in how it shares one Manager between namespaces.
import { socket as sharedSocket } from '@/lib/socket';
import { useZoomSocket, ZOOM_SERVER_DISCONNECT_RETRY_MS } from '../useZoomSocket';

const ZOOM = '/zoom';

describe('useZoomSocket connection', () => {
    const opened: Manager[] = [];
    const zoomSockets: Socket[] = [];
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

    beforeEach(() => {
        vi.useFakeTimers();
        // No network: only record which Managers are asked to open.
        vi.spyOn(Manager.prototype, 'open').mockImplementation(function (this: Manager) {
            opened.push(this);
            return this;
        });
        const socketFor = Manager.prototype.socket;
        vi.spyOn(Manager.prototype, 'socket').mockImplementation(function (this: Manager, nsp, opts) {
            const created = socketFor.call(this, nsp, opts);
            if (nsp === ZOOM) zoomSockets.push(created);
            return created;
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
        opened.length = 0;
        zoomSockets.length = 0;
    });

    it('opens its own connection with credentials while the shared socket exists but is closed', () => {
        const { unmount } = renderHook(() => useZoomSocket(), { wrapper });
        const [zoom] = zoomSockets;
        expect(zoom.active).toBe(true);
        expect(opened).toContain(zoom.io);
        expect(zoom.io).not.toBe(sharedSocket.io);
        expect(zoom.io.opts.withCredentials).toBe(true);
        unmount();
    });

    it('closes the connection when leaving the page and leaves the shared one alone', () => {
        const sharedClose = vi.spyOn(sharedSocket.io, '_close');
        const { unmount } = renderHook(() => useZoomSocket(), { wrapper });
        const [zoom] = zoomSockets;
        const close = vi.spyOn(zoom.io, '_close');
        unmount();
        expect(zoom.active).toBe(false);
        expect(close).toHaveBeenCalled();
        expect(sharedClose).not.toHaveBeenCalled();
    });

    it('reconnects after the server closed it (expired cookie), but not once the page is left', () => {
        const { unmount } = renderHook(() => useZoomSocket(), { wrapper });
        const [zoom] = zoomSockets;
        const connect = vi.spyOn(zoom, 'connect').mockReturnValue(zoom);
        const serverDisconnect = () => act(() => { zoom.listeners('disconnect').forEach((fn) => (fn as (r: string) => void)('io server disconnect')); });

        serverDisconnect();
        act(() => { vi.advanceTimersByTime(ZOOM_SERVER_DISCONNECT_RETRY_MS); });
        expect(connect).toHaveBeenCalledTimes(1);

        serverDisconnect();
        unmount();
        vi.advanceTimersByTime(ZOOM_SERVER_DISCONNECT_RETRY_MS * 2);
        expect(connect).toHaveBeenCalledTimes(1);
    });
});
