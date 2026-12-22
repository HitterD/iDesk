import { useEffect, useCallback, useRef, useState } from 'react';
import { createElement } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { io, Socket } from 'socket.io-client';
import { toast } from 'sonner';
import { CalendarPlus, CalendarX2, Settings, RefreshCw } from 'lucide-react';

/**
 * Server origin for the /zoom namespace. A REST base such as `https://host/api` or `/v1` must be stripped:
 * Socket.IO reads a URL path as the namespace, so `https://host/api/zoom` asks for "/api/zoom", which does not exist.
 */
export function resolveZoomSocketOrigin(raw: string = import.meta.env.VITE_SOCKET_URL || import.meta.env.VITE_API_URL || window.location.origin): string {
    return raw.replace(/\/v1\/?$/, '').replace(/\/api\/?$/, '').replace(/\/+$/, '');
}

/** Wait before reconnecting after the server closed the socket (e.g. the access cookie was about to be refreshed). */
export const ZOOM_SERVER_DISCONNECT_RETRY_MS = 3000;

interface ZoomSocketEvents {
    'booking:created': (data: any) => void;
    'booking:cancelled': (data: { bookingId: string; reason?: string }) => void;
    'booking:updated': (data: any) => void;
    'calendar:updated': (data: { accountId: string; action: string }) => void;
    'settings:updated': (data: { timestamp: string }) => void;
    'sync:completed': (data: { updatedCount: number }) => void;
}

const ic = (Cmp: typeof CalendarPlus) => createElement(Cmp, { className: 'h-4 w-4' });

/**
 * Hook for real-time Zoom calendar updates via Socket.IO
 * Automatically invalidates React Query cache when updates are received
 */
export function useZoomSocket(accountId?: string) {
    const queryClient = useQueryClient();
    const socketRef = useRef<Socket | null>(null);
    const [isConnected, setIsConnected] = useState(false);
    /** True once the first connection attempt has succeeded or failed. */
    const [hasTried, setHasTried] = useState(false);

    // Handle calendar update
    const handleCalendarUpdate = useCallback((data: { accountId: string; action: string }) => {
        // Invalidate calendar queries to refetch
        queryClient.invalidateQueries({ queryKey: ['zoom-calendar'] });
        queryClient.invalidateQueries({ queryKey: ['zoom-calendar-merged'] });
        queryClient.invalidateQueries({ queryKey: ['zoom-calendar-batch'] });
        queryClient.invalidateQueries({ queryKey: ['zoom-account-load-summary'] });
        queryClient.invalidateQueries({ queryKey: ['admin-zoom-bookings'] });
        queryClient.invalidateQueries({ queryKey: ['my-upcoming-zoom-bookings'] });
        queryClient.invalidateQueries({ queryKey: ['my-zoom-bookings'] });
        queryClient.invalidateQueries({ queryKey: ['zoom-booking'] });

        // Show toast for visibility
        if (data.action === 'created') {
            toast.info('Booking baru ditambahkan ke kalender', { icon: ic(CalendarPlus) });
        } else if (data.action === 'cancelled') {
            toast.info('Booking dibatalkan', { icon: ic(CalendarX2) });
        }
    }, [queryClient]);

    // Handle settings update
    const handleSettingsUpdate = useCallback(() => {
        queryClient.invalidateQueries({ queryKey: ['zoom-settings'] });
        queryClient.invalidateQueries({ queryKey: ['zoom-accounts'] });
        toast.info('Pengaturan diperbarui', { icon: ic(Settings) });
    }, [queryClient]);

    // Handle booking created (for specific account)
    const handleBookingCreated = useCallback((_data: any) => {
        queryClient.invalidateQueries({ queryKey: ['zoom-calendar'] });
        queryClient.invalidateQueries({ queryKey: ['zoom-calendar-merged'] });
        queryClient.invalidateQueries({ queryKey: ['zoom-calendar-batch'] });
        queryClient.invalidateQueries({ queryKey: ['zoom-account-load-summary'] });
        queryClient.invalidateQueries({ queryKey: ['my-upcoming-zoom-bookings'] });
        queryClient.invalidateQueries({ queryKey: ['my-zoom-bookings'] });
        queryClient.invalidateQueries({ queryKey: ['zoom-booking'] });
    }, [queryClient]);

    // Handle booking cancelled
    const handleBookingCancelled = useCallback((_data: { bookingId: string; reason?: string }) => {
        queryClient.invalidateQueries({ queryKey: ['zoom-calendar'] });
        queryClient.invalidateQueries({ queryKey: ['zoom-calendar-merged'] });
        queryClient.invalidateQueries({ queryKey: ['zoom-calendar-batch'] });
        queryClient.invalidateQueries({ queryKey: ['zoom-account-load-summary'] });
        queryClient.invalidateQueries({ queryKey: ['my-upcoming-zoom-bookings'] });
        queryClient.invalidateQueries({ queryKey: ['my-zoom-bookings'] });
        queryClient.invalidateQueries({ queryKey: ['zoom-booking'] });
    }, [queryClient]);

    const handleSyncCompleted = useCallback((data: { updatedCount: number }) => {
        if (data.updatedCount > 0) {
            queryClient.invalidateQueries({ queryKey: ['zoom-calendar'] });
            queryClient.invalidateQueries({ queryKey: ['zoom-calendar-merged'] });
            queryClient.invalidateQueries({ queryKey: ['zoom-calendar-batch'] });
            queryClient.invalidateQueries({ queryKey: ['zoom-account-load-summary'] });
            queryClient.invalidateQueries({ queryKey: ['admin-zoom-bookings'] });
            queryClient.invalidateQueries({ queryKey: ['my-upcoming-zoom-bookings'] });
            queryClient.invalidateQueries({ queryKey: ['my-zoom-bookings'] });
            toast.info(`Jadwal Zoom diperbarui (${data.updatedCount} perubahan)`, {
                id: 'zoom-calendar-sync',
                icon: ic(RefreshCw),
            });
        }
    }, [queryClient]);

    useEffect(() => {
        // Own connection, not the shared one of lib/socket: a namespace on that Manager inherits its
        // autoConnect: false and never opens, and it would authenticate with the cookie from when the shared
        // connection was opened. A separate one always sends the current HttpOnly cookie, and closes on unmount.
        const socket = io(`${resolveZoomSocketOrigin()}/zoom`, {
            multiplex: false,
            withCredentials: true,
            transports: ['websocket', 'polling'],
            reconnection: true,
            reconnectionAttempts: Infinity,
            reconnectionDelay: 1000,
            reconnectionDelayMax: 5000,
            timeout: 10000,
            autoConnect: true,
        });

        socketRef.current = socket;

        let retryTimer: ReturnType<typeof setTimeout> | undefined;
        let dropped = false;

        const handleConnect = () => {
            console.log('[Zoom Socket] Connected', { accountId });
            setIsConnected(true);
            setHasTried(true);

            // Changes made while disconnected were not pushed.
            if (dropped) {
                dropped = false;
                handleBookingCreated(undefined);
            }

            // Subscribe to specific account if provided
            if (accountId) {
                socket.emit('subscribe:account', accountId);
            }
        };

        const handleDisconnect = (reason?: string) => {
            console.log('[Zoom Socket] Disconnected');
            setIsConnected(false);
            dropped = true;
            // socket.io does not reconnect by itself after the server closed the namespace.
            if (reason === 'io server disconnect') {
                clearTimeout(retryTimer);
                retryTimer = setTimeout(() => socket.connect(), ZOOM_SERVER_DISCONNECT_RETRY_MS);
            }
        };

        const handleConnectError = (err: Error) => {
            console.warn('[Zoom Socket] Connection failed', err.message);
            setIsConnected(false);
            setHasTried(true);
        };

        socket.on('connect', handleConnect);
        socket.on('disconnect', handleDisconnect);
        socket.on('connect_error', handleConnectError);

        // Register event handlers
        socket.on('calendar:updated', handleCalendarUpdate);
        socket.on('settings:updated', handleSettingsUpdate);
        socket.on('booking:created', handleBookingCreated);
        socket.on('booking:cancelled', handleBookingCancelled);
        socket.on('sync:completed', handleSyncCompleted);

        return () => {
            clearTimeout(retryTimer);
            // Unsubscribe from account
            if (accountId) {
                socket.emit('unsubscribe:account', accountId);
            }
            socket.off('connect', handleConnect);
            socket.off('disconnect', handleDisconnect);
            socket.off('connect_error', handleConnectError);
            socket.off('calendar:updated', handleCalendarUpdate);
            socket.off('settings:updated', handleSettingsUpdate);
            socket.off('booking:created', handleBookingCreated);
            socket.off('booking:cancelled', handleBookingCancelled);
            socket.off('sync:completed', handleSyncCompleted);
            socket.disconnect();
        };
    }, [accountId, handleCalendarUpdate, handleSettingsUpdate, handleBookingCreated, handleBookingCancelled, handleSyncCompleted]);

    // Manual subscribe/unsubscribe methods
    const subscribeToAccount = useCallback((newAccountId: string) => {
        if (socketRef.current?.connected) {
            socketRef.current.emit('subscribe:account', newAccountId);
        }
    }, []);

    const unsubscribeFromAccount = useCallback((oldAccountId: string) => {
        if (socketRef.current?.connected) {
            socketRef.current.emit('unsubscribe:account', oldAccountId);
        }
    }, []);

    return {
        subscribeToAccount,
        unsubscribeFromAccount,
        isConnected,
        hasTried,
    };
}
