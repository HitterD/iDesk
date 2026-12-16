import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Clock, Eye, RotateCcw } from 'lucide-react';
import { ActionItem, SnoozeDuration } from './types/action-item.types';
import { useSnoozeActionItem } from '../../features/notifications/hooks/useSnoozeActionItem';
import { useOpenActionItem } from '../../features/notifications/hooks/useOpenActionItem';
import { ENTITY_CONFIG, URGENCY_CONFIG, SNOOZE_OPTIONS } from './constants/action-item.constants';

const URGENCY_ACCENT: Record<ActionItem['urgency'], string> = {
    CRITICAL: 'bg-red-500',
    HIGH: 'bg-amber-500',
    NORMAL: 'bg-transparent',
};

function timeAgo(iso: string): string {
    const diff = Date.now() - new Date(iso).getTime();
    const m = Math.floor(diff / 60000);
    if (m < 1) return 'baru saja';
    if (m < 60) return `${m} mnt lalu`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h} jam lalu`;
    return `${Math.floor(h / 24)} hr lalu`;
}

/** "14.30" today, "besok 08.00" tomorrow, otherwise the date too. */
export function formatReturnTime(iso: string, now: Date = new Date()): string {
    const at = new Date(iso);
    const time = at.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    const dayDiff = Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
    if (dayDiff === 0) return time;
    if (dayDiff === 1) return `besok ${time}`;
    return `${at.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })} ${time}`;
}

/** Why the item is off the badge, or null while it still waits for action. */
function setAsideLabel(item: ActionItem): string | null {
    if (item.isSnoozed && item.snoozeUntil) return `Ditunda, muncul lagi ${formatReturnTime(item.snoozeUntil)}`;
    if (item.isOpened && item.openedUntil) return `Sudah dibuka, muncul lagi ${formatReturnTime(item.openedUntil)} bila belum selesai`;
    return null;
}

interface ActionRowProps {
    item: ActionItem;
    onClick: () => void;
    index: number;
}

export const ActionRow: React.FC<ActionRowProps> = ({ item, onClick, index }) => {
    const { snooze, unsnooze, isSnoozing } = useSnoozeActionItem();
    const { unmarkOpened } = useOpenActionItem();
    const [showSnoozeMenu, setShowSnoozeMenu] = useState(false);
    const menuRef = useRef<HTMLDivElement>(null);

    const entityCfg = ENTITY_CONFIG[item.entityType] || ENTITY_CONFIG.TICKET;
    const urgencyCfg = URGENCY_CONFIG[item.urgency] || URGENCY_CONFIG.NORMAL;
    const asideLabel = setAsideLabel(item);
    const isSetAside = Boolean(item.isSnoozed || item.isOpened);

    // Close the snooze menu on a click anywhere else.
    useEffect(() => {
        if (!showSnoozeMenu) return;
        const close = (e: MouseEvent) => {
            if (!menuRef.current?.contains(e.target as Node)) setShowSnoozeMenu(false);
        };
        document.addEventListener('mousedown', close);
        return () => document.removeEventListener('mousedown', close);
    }, [showSnoozeMenu]);

    const handleSnooze = (duration: SnoozeDuration) => {
        snooze({ entityType: item.entityType, entityId: item.entityId, duration });
        setShowSnoozeMenu(false);
    };

    const handleRestore = (e: React.MouseEvent) => {
        e.stopPropagation();
        if (item.isSnoozed) unsnooze({ entityType: item.entityType, entityId: item.entityId });
        else unmarkOpened(item);
    };

    return (
        <motion.div
            layout
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ delay: index * 0.02, duration: 0.15 }}
            onClick={onClick}
            data-set-aside={isSetAside || undefined}
            className={`group relative pl-4 pr-3 py-3 border-b border-border last:border-b-0 hover:bg-fill transition-colors cursor-pointer flex items-start gap-3 ${
                isSetAside ? 'bg-fill/40' : ''
            }`}
        >
            {/* Urgency accent: only what needs attention gets color */}
            {!isSetAside && <span className={`absolute left-0 top-2 bottom-2 w-[3px] rounded-r ${URGENCY_ACCENT[item.urgency]}`} />}

            <div className={`mt-0.5 w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                isSetAside ? 'bg-fill text-slate-300 dark:text-slate-600' : 'bg-fill text-slate-500 dark:text-slate-400 group-hover:text-primary'
            } transition-colors`}>
                {entityCfg.icon}
            </div>

            <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5 text-[11px] leading-none">
                    <span className="font-medium text-muted-foreground">{entityCfg.label}</span>
                    {item.urgency !== 'NORMAL' && !isSetAside && (
                        <>
                            <span className="text-slate-300 dark:text-slate-600">·</span>
                            <span className={`inline-flex items-center gap-1 font-medium ${urgencyCfg.textColor}`}>
                                <span className={`w-1.5 h-1.5 rounded-full ${urgencyCfg.dot}`} />
                                {urgencyCfg.label}
                            </span>
                        </>
                    )}
                    <span className="text-slate-300 dark:text-slate-600">·</span>
                    <span className="text-slate-400 dark:text-slate-500">{timeAgo(item.createdAt)}</span>
                </div>

                <h4 className={`text-[13px] leading-snug truncate mt-1 transition-colors ${
                    isSetAside ? 'font-normal text-muted-foreground' : 'font-medium text-slate-900 dark:text-slate-100 group-hover:text-primary'
                }`}>
                    {item.title}
                </h4>

                {item.description && (
                    <p className="text-[12px] text-muted-foreground truncate mt-0.5">{item.description}</p>
                )}

                {asideLabel && (
                    <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {item.isSnoozed ? <Clock className="w-3 h-3 shrink-0" /> : <Eye className="w-3 h-3 shrink-0" />}
                        <span className="truncate">{asideLabel}</span>
                    </div>
                )}
            </div>

            <div className="flex items-center gap-1 shrink-0 self-center" onClick={e => e.stopPropagation()}>
                {isSetAside ? (
                    <button
                        onClick={handleRestore}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-muted-foreground hover:text-card-foreground hover:bg-fill transition-colors"
                        title="Kembalikan ke daftar aktif"
                    >
                        <RotateCcw className="w-3 h-3" />
                        Tampilkan lagi
                    </button>
                ) : (
                    <div className="relative" ref={menuRef}>
                        <button
                            onClick={() => setShowSnoozeMenu(v => !v)}
                            disabled={isSnoozing}
                            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-fill transition-colors"
                            title="Tunda reminder"
                            aria-label="Tunda reminder"
                        >
                            <Clock className="w-3.5 h-3.5" />
                        </button>
                        {showSnoozeMenu && (
                            <div className="absolute right-0 top-8 z-50 bg-card border border-border rounded-lg shadow-lg py-1 w-32 animate-in fade-in zoom-in-95">
                                <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 border-b border-border/80 mb-0.5">
                                    Tunda selama
                                </div>
                                {SNOOZE_OPTIONS.map(opt => (
                                    <button
                                        key={opt.value}
                                        onClick={() => handleSnooze(opt.value)}
                                        className="w-full text-left px-3 py-1.5 text-[12px] text-card-foreground hover:bg-fill transition-colors"
                                    >
                                        {opt.label}
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                )}

                <button
                    onClick={onClick}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                        isSetAside
                            ? 'text-muted-foreground hover:bg-fill hover:text-card-foreground'
                            : 'bg-fill text-card-foreground hover:bg-primary hover:text-white dark:hover:bg-primary dark:hover:text-white'
                    }`}
                >
                    {item.entityType === 'ZOOM' ? 'Join' : 'Buka'}
                </button>
            </div>
        </motion.div>
    );
};
