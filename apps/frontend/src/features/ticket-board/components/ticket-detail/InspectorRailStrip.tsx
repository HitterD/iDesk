import React, { useEffect, useRef } from 'react';
import { FileText, Info, KeyRound, ListChecks, Package, User, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { RequestKind } from '../request-flow/requestKind';
import './ticket-detail-compact.css';

export type InspectorSectionKey = 'prog' | 'data' | 'doc';

interface StripItem {
    key: InspectorSectionKey;
    label: string;
    icon: React.ElementType;
}

function getStripItems(isRequestTicket: boolean, requestKind?: RequestKind): StripItem[] {
    if (!isRequestTicket) {
        return [
            { key: 'prog', label: 'Properti', icon: Info },
            { key: 'data', label: 'Pelapor', icon: User },
        ];
    }
    return [
        { key: 'prog', label: 'Progres', icon: ListChecks },
        { key: 'data', label: requestKind === 'EFORM' ? 'Akses' : 'Barang', icon: requestKind === 'EFORM' ? KeyRound : Package },
        { key: 'doc', label: 'Dokumen', icon: FileText },
    ];
}

interface InspectorStripProps {
    isRequestTicket: boolean;
    requestKind?: RequestKind;
    isOpen: boolean;
    activeSection: InspectorSectionKey | null;
    onSelectSection: (key: InspectorSectionKey) => void;
}

/** Slim 56 px icon rail shown on desktop viewports narrower than 1440 px. */
export const InspectorStrip: React.FC<InspectorStripProps> = ({
    isRequestTicket,
    requestKind,
    isOpen,
    activeSection,
    onSelectSection,
}) => {
    const items = getStripItems(isRequestTicket, requestKind);
    return (
        <aside className="istrip hidden lg:flex" aria-label="Panel info" data-testid="inspector-strip">
            {items.map((item) => {
                const Icon = item.icon;
                const active = isOpen && (activeSection === item.key || (!activeSection && item.key === 'prog'));
                return (
                    <button
                        key={item.key}
                        type="button"
                        className={cn('istrip-b', active && 'is-on')}
                        onClick={() => onSelectSection(item.key)}
                        aria-expanded={isOpen}
                        aria-label={item.label}
                        title={item.label}
                    >
                        <Icon aria-hidden="true" />
                        <span>{item.label}</span>
                    </button>
                );
            })}
        </aside>
    );
};

interface InspectorDrawerProps {
    isOpen: boolean;
    activeSection: InspectorSectionKey | null;
    onClose: () => void;
    children: React.ReactNode;
}

const SECTION_SELECTORS: Record<InspectorSectionKey, string> = {
    prog: '[data-inspector-section="prog"], [aria-label="Progres"], [aria-label="Properti"], .req-pcard',
    data: '[data-inspector-section="data"], [aria-label="Akses"], [aria-label="Barang"], [aria-label="Pemohon"], [aria-label="Ditangani oleh"]',
    doc: '[data-inspector-section="doc"], [aria-label="Dokumen ringkas"], [aria-label="Dokumen"]',
};

/** Overlay inspector drawer rendered inside `.ticket-detail-surface` when viewport < 1440 px. */
export const InspectorDrawer: React.FC<InspectorDrawerProps> = ({
    isOpen,
    activeSection,
    onClose,
    children,
}) => {
    const bodyRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!isOpen) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [isOpen, onClose]);

    useEffect(() => {
        if (!isOpen || !activeSection || !bodyRef.current) return;
        const target = bodyRef.current.querySelector<HTMLElement>(SECTION_SELECTORS[activeSection]);
        target?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    }, [isOpen, activeSection]);

    if (!isOpen) return null;

    return (
        <aside
            className="idrawer custom-scrollbar hidden lg:grid"
            aria-label="Info tiket"
            data-testid="inspector-drawer"
        >
            <div className="idrawer-h">
                <b>Info tiket</b>
                <button
                    type="button"
                    className="idesk-btn is-subtle td-act-panel"
                    onClick={onClose}
                    aria-label="Tutup info tiket"
                    title="Tutup"
                >
                    <X className="h-4 w-4" aria-hidden="true" />
                </button>
            </div>
            <div ref={bodyRef} className="idrawer-body">
                {children}
            </div>
        </aside>
    );
};
