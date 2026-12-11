import React from 'react';
import { ArrowDown, Pin, Wifi } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatDateTimeID, formatRelativeTime } from '@/lib/utils/dateFormat';
import { useEscapeLayer } from '@/lib/escapeLayers';
import { toDisplayName } from './messageThread';
import { stripSheetFormat } from './sheet/sheetFormat';

interface HeaderPinButtonProps {
    open: boolean;
    onToggle: () => void;
}

/** Compact pin icon toggle in the ticket header for ordinary (non-request) tickets. */
export const HeaderPinButton: React.FC<HeaderPinButtonProps> = ({ open, onToggle }) => (
    <button
        type="button"
        onClick={onToggle}
        className={cn('idesk-btn is-subtle td-act-panel ah-pin', open && 'is-on')}
        aria-expanded={open}
        aria-label="Laporan awal (disematkan)"
        title="Laporan awal (disematkan)"
        data-testid="header-pin-toggle"
    >
        <Pin className="h-4 w-4" aria-hidden="true" />
    </button>
);

interface HeaderPinPopoverProps {
    open: boolean;
    requesterName: string;
    description?: string | null;
    createdAt: string;
    device?: string | null;
    isConnected?: boolean;
    onJumpToRoot?: () => void;
    onClose: () => void;
}

/** Expandable opening-report summary folded behind the header pin icon on ordinary tickets. */
export const HeaderPinPopover: React.FC<HeaderPinPopoverProps> = ({
    open,
    requesterName,
    description,
    createdAt,
    device,
    isConnected,
    onJumpToRoot,
    onClose,
}) => {
    useEscapeLayer(open, onClose);
    if (!open) return null;
    return (
        <div className="ah-pinpop" role="region" aria-label="Laporan awal disematkan" data-testid="header-pin-popover">
            <div className="ah-pinpop-head">
                <b>
                    <Pin aria-hidden="true" />
                    Laporan awal · {toDisplayName(requesterName)}
                </b>
                <div className="ah-pinpop-meta">
                    {device && (
                        <span className="rounded-md bg-slate-200/80 px-1.5 py-0.5 font-mono text-[11px] text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            {device}
                        </span>
                    )}
                    {isConnected !== undefined && (
                        <span className={cn('ah-pinpop-live', isConnected ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400')}>
                            <Wifi className="h-3 w-3" aria-hidden="true" />
                            <span>{isConnected ? 'Live' : 'Offline'}</span>
                        </span>
                    )}
                </div>
            </div>
            <p className="whitespace-pre-wrap">{(description && stripSheetFormat(description)) || 'Tidak ada deskripsi'}</p>
            <div className="ah-pinpop-foot">
                <small>{formatDateTimeID(createdAt)} ({formatRelativeTime(createdAt)})</small>
                {onJumpToRoot && (
                    <button
                        type="button"
                        className="ah-pinpop-jump"
                        onClick={() => {
                            onJumpToRoot();
                            onClose();
                        }}
                    >
                        <ArrowDown className="h-3 w-3" aria-hidden="true" />
                        Lompat ke pesan
                    </button>
                )}
            </div>
        </div>
    );
};
