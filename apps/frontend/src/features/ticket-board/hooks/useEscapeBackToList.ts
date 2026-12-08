import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { canHandleEscape } from '@/lib/escapeLayers';
import { RESTORE_LIST_SCROLL_STATE, resolveTicketBackTarget } from '../utils/ticketBackTarget';

const isTypingField = (el: Element | null) =>
    el instanceof HTMLElement && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);

/**
 * Esc on a ticket page with nothing above it goes back to the list. Layers (dialogs, drawers, popovers,
 * the composer's quote / draft) consume Esc first; a non-empty field is left to the shell, which blurs it;
 * only the empty chat composer (`data-esc-passthrough`) lets Esc through.
 */
export function useEscapeBackToList(handlingTeam: string | null | undefined, enabled = true) {
    const navigate = useNavigate();
    const location = useLocation();
    const targetRef = useRef('/tickets/list');
    useEffect(() => {
        targetRef.current = resolveTicketBackTarget({ state: location.state, search: location.search, handlingTeam }).path;
    }, [location.state, location.search, handlingTeam]);

    useEffect(() => {
        if (!enabled) return;
        const onKey = (e: KeyboardEvent) => {
            if (!canHandleEscape(e)) return;
            const active = document.activeElement;
            if (isTypingField(active) && !(active as HTMLElement).hasAttribute('data-esc-passthrough')) return;
            e.preventDefault();
            navigate(targetRef.current, { state: RESTORE_LIST_SCROLL_STATE });
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [enabled, navigate]);
}
