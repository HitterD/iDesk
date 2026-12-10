import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { ChevronDown, ListFilter, UserCheck, UserRound } from 'lucide-react';
import { cn } from '@/lib/utils';
import { PersonFilterPopover } from './PersonFilterPopover';
import type { PersonFilterModel } from '../../hooks/usePersonFilters';

export type PersonFilterField = 'requester' | 'pic';

const FIELD = {
    requester: { label: 'Pemohon', icon: UserRound, placeholder: 'Cari nama atau departemen…' },
    pic: { label: 'PIC', icon: UserCheck, placeholder: 'Cari nama PIC…' },
} as const;

/** Short value for the toolbar pop: "Semua", "Saya", "JARWO", "JARWO +2". */
export function summarize(names: string[]): string {
    if (names.length === 0) return 'Semua';
    const first = names[0] === 'Saya' || names[0] === 'Belum ada PIC' ? names[0] : names[0].split(' ')[0];
    return names.length > 1 ? `${first} +${names.length - 1}` : first;
}

const Count = ({ n }: { n: number }) => (n > 0 ? <span className="pf-count" aria-hidden="true">{n}</span> : null);

type TriggerProps = ButtonHTMLAttributes<HTMLButtonElement> & { field: PersonFilterField; count: number };

const PopButton = forwardRef<HTMLButtonElement, TriggerProps & { names: string[] }>(
    ({ field, names, count, ...props }, ref) => {
        const { label, icon: Icon } = FIELD[field];
        return (
            <button ref={ref} type="button" {...props} className={cn('ticket-pill ticket-tone-neutral queue-pop', count > 0 && 'is-set')}
                aria-label={`${label}: ${count ? `${count} dipilih` : 'Semua'}`}>
                <Icon aria-hidden="true" className="h-3.5 w-3.5" />
                <span className="queue-pop-k">{label}</span><span className="queue-pop-v">{summarize(names)}</span>
                <Count n={count} /><ChevronDown aria-hidden="true" />
            </button>
        );
    },
);
PopButton.displayName = 'PopButton';

const HeadButton = forwardRef<HTMLButtonElement, TriggerProps>(
    ({ field, count, ...props }, ref) => (
        <button ref={ref} type="button" {...props} className={cn('pf-head', count > 0 && 'is-set')}
            aria-label={`Filter ${FIELD[field].label}${count ? `, ${count} dipilih` : ''}`}>
            <span>{FIELD[field].label}</span><ListFilter aria-hidden="true" /><Count n={count} />
        </button>
    ),
);
HeadButton.displayName = 'HeadButton';

interface PersonFilterControlProps {
    field: PersonFilterField;
    model: PersonFilterModel;
    /** `pop`: toolbar button beside Status / Prioritas. `head`: filter icon in the column header. */
    variant: 'pop' | 'head';
}

/** One Pemohon / PIC filter trigger; toolbar and column header share the model, so they stay in sync. */
export function PersonFilterControl({ field, model, variant }: PersonFilterControlProps) {
    const kind = field === 'requester' ? model.requester : model.pic;
    const count = kind.selected.length;
    return (
        <PersonFilterPopover label={FIELD[field].label} selected={kind.selected} onChange={kind.onChange} options={kind.options}
            me={model.me} allowUnassigned={field === 'pic'} searchPlaceholder={FIELD[field].placeholder}
            onSearch={field === 'requester' ? model.requester.onSearch : undefined}
            isLoading={field === 'requester' ? model.requester.isLoading : false}>
            {variant === 'pop'
                ? <PopButton field={field} count={count} names={kind.selected.map(kind.nameOf)} />
                : <HeadButton field={field} count={count} />}
        </PersonFilterPopover>
    );
}
