import { useSyncExternalStore } from 'react';
import { Table2, X } from 'lucide-react';
import { cn } from '@/lib/utils';

const TIP_KEY_PREFIX = 'idesk-tip-excel-paste-v1:';
const TIP_CHANGED_EVENT = 'idesk:excel-paste-tip-changed';
const dismissedInSession = new Set<string>();

function subscribe(listener: () => void) {
    window.addEventListener(TIP_CHANGED_EVENT, listener);
    window.addEventListener('storage', listener);
    return () => {
        window.removeEventListener(TIP_CHANGED_EVENT, listener);
        window.removeEventListener('storage', listener);
    };
}

/** A dismissal is shared by both composers and tabs, but not by different accounts. */
export function useSheetPasteTip(userId?: string) {
    const key = userId ? `${TIP_KEY_PREFIX}${userId}` : null;
    const visible = useSyncExternalStore(subscribe, () => {
        if (!key || dismissedInSession.has(key)) return false;
        try { return localStorage.getItem(key) !== '1'; } catch { return true; }
    }, () => false);
    const dismiss = () => {
        if (!key) return;
        try { localStorage.setItem(key, '1'); } catch { dismissedInSession.add(key); }
        window.dispatchEvent(new Event(TIP_CHANGED_EVENT));
    };
    return { visible, dismiss };
}

export function SheetPasteTip({ onDismiss, className }: { onDismiss: () => void; className?: string }) {
    return <div className={cn('chat-compose-ctx sheet-tip', className)} role="note">
        <Table2 aria-hidden="true" />
        <span className="chat-ctx-t"><b className="sheet-tip-badge">Baru</b> tabel dari Excel bisa langsung di-paste, format dan warnanya ikut.</span>
        <button type="button" className="chat-ctx-x" aria-label="Tutup tip" title="Tutup tip" onClick={onDismiss}><X aria-hidden="true" /></button>
    </div>;
}
