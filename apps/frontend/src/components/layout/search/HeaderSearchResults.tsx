import { Fragment, type ReactNode } from 'react';
import { ArrowRight, BookOpen, CornerDownLeft, History, LayoutGrid, Loader2, Search, Ticket } from 'lucide-react';
import { cn } from '@/lib/utils';
import { STATUS_CONFIG } from '@/lib/constants/ticket.constants';
import { ticketSearchTokens } from '@/lib/ticketSearch';
import type { HeaderGroup, HeaderOption } from './headerSearchModel';

interface HeaderSearchResultsProps {
    id: string;
    groups: HeaderGroup[];
    query: string;
    activeIndex: number;
    isTyping: boolean;
    isLoading: boolean;
    onPick: (option: HeaderOption) => void;
    onHover: (index: number) => void;
}

export const optionId = (listId: string, index: number) => `${listId}-opt-${index}`;

/** Marks each searched word in a line of text. */
function Highlight({ text, query }: { text: string; query: string }) {
    const tokens = ticketSearchTokens(query).filter((t) => t.length > 0);
    if (!tokens.length) return <>{text}</>;
    const escaped = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const parts = text.split(new RegExp(`(${escaped.join('|')})`, 'gi'));
    return <>{parts.map((part, i) => (i % 2 === 1 ? <mark key={i}>{part}</mark> : <Fragment key={i}>{part}</Fragment>))}</>;
}

function StatusChip({ status }: { status?: string }) {
    if (!status) return null;
    const config = STATUS_CONFIG[status];
    return <span className={cn('hs-status', config?.color)}>{config?.label ?? status.replace(/_/g, ' ')}</span>;
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

function OptionBody({ option, query }: { option: HeaderOption; query: string }): ReactNode {
    switch (option.kind) {
        case 'ticket':
            return (<>
                <Ticket className="hs-icon" aria-hidden="true" />
                <span className="hs-main">
                    <span className="hs-meta">{option.ticketNumber ? <span className="hs-num">#<Highlight text={option.ticketNumber} query={query} /></span> : null}{option.userName ? <span><Highlight text={option.userName} query={query} /></span> : null}</span>
                    <span className="hs-title"><Highlight text={option.title} query={query} /></span>
                </span>
                <StatusChip status={option.status} />
            </>);
        case 'menu':
            return (<>
                <LayoutGrid className="hs-icon" aria-hidden="true" />
                <span className="hs-main"><span className="hs-title"><Highlight text={option.entry.label} query={query} /></span>{option.entry.group ? <span className="hs-meta">{option.entry.group}</span> : null}</span>
                <ArrowRight className="hs-trail" aria-hidden="true" />
            </>);
        case 'article':
            return (<>
                <BookOpen className="hs-icon" aria-hidden="true" />
                <span className="hs-main"><span className="hs-title"><Highlight text={option.title} query={query} /></span>{option.category ? <span className="hs-meta">{option.category}</span> : null}</span>
            </>);
        case 'person':
            return (<>
                <span className="hs-avatar" aria-hidden="true">{initials(option.fullName)}</span>
                <span className="hs-main">
                    <span className="hs-title"><Highlight text={option.fullName} query={query} /></span>
                    <span className="hs-meta">{[option.employeeId && `NIK ${option.employeeId}`, option.department].filter(Boolean).join(' · ') || option.email}</span>
                </span>
                <span className="hs-trail-text">Lihat tiketnya</span>
            </>);
        case 'all':
            return (<>
                <Search className="hs-icon" aria-hidden="true" />
                <span className="hs-main"><span className="hs-title">Lihat semua tiket untuk “{option.query}”</span></span>
                <kbd className="hs-kbd"><CornerDownLeft aria-hidden="true" /> Enter</kbd>
            </>);
    }
}

function EmptyState({ query, isTyping }: { query: string; isTyping: boolean }) {
    if (!isTyping) {
        return <p className="hs-empty"><History aria-hidden="true" />Ketik nomor tiket, judul, nama pemohon, NIK, artikel, atau nama menu.</p>;
    }
    return (
        <div className="hs-empty">
            <p className="hs-empty-title">Tidak ada yang cocok dengan “{query.trim()}”.</p>
            <p>Coba kata lain, sebagian nomor tiket (misalnya 0004), NIK, atau nama pemohon.</p>
        </div>
    );
}

/** The dropdown under the header search: groups of options with one active row for the keyboard. */
export function HeaderSearchResults({ id, groups, query, activeIndex, isTyping, isLoading, onPick, onHover }: HeaderSearchResultsProps) {
    let index = -1;
    const hasOptions = groups.some((g) => g.options.length > 0);
    return (
        <div className="hs-panel" role="listbox" id={id} aria-label="Hasil pencarian">
            {isLoading && !hasOptions ? <p className="hs-loading"><Loader2 className="animate-spin" aria-hidden="true" />Mencari…</p> : null}
            {!isLoading && !hasOptions ? <EmptyState query={query} isTyping={isTyping} /> : null}
            {groups.map((group) => (
                <div key={group.id} className={cn('hs-group', group.id === 'all' && 'is-all')} role="group" aria-label={group.label || undefined}>
                    {group.label ? <p className="hs-group-label">{group.label}</p> : null}
                    {group.options.map((option) => {
                        index += 1;
                        const current = index;
                        return (
                            <div key={`${group.id}-${current}`} id={optionId(id, current)} role="option" aria-selected={activeIndex === current}
                                className={cn('hs-option', activeIndex === current && 'is-active')}
                                onMouseDown={(event) => event.preventDefault()} onMouseMove={() => onHover(current)} onClick={() => onPick(option)}>
                                <OptionBody option={option} query={isTyping ? query : ''} />
                            </div>
                        );
                    })}
                </div>
            ))}
            {hasOptions ? <p className="hs-foot"><span><kbd>↑</kbd><kbd>↓</kbd> pilih</span><span><kbd>Enter</kbd> buka</span><span><kbd>Esc</kbd> tutup</span></p> : null}
        </div>
    );
}
