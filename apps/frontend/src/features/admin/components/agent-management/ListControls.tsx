import { ArrowDown, ArrowUp, Check, ChevronsUpDown, Minus } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { SortDirection } from './user-views';

export const ariaSort = <K extends string>(column: K, sort: K, direction: SortDirection) =>
    column !== sort ? 'none' : direction === 'ASC' ? 'ascending' : 'descending';

interface SortButtonProps<K extends string> {
    column: K;
    sort: K;
    direction: SortDirection;
    onSort: (key: K) => void;
    children: string;
}

/** Column head that sorts its list. The cell around it carries `aria-sort`. */
export function SortButton<K extends string>({ column, sort, direction, onSort, children }: SortButtonProps<K>) {
    const isCurrent = column === sort;
    const Icon = !isCurrent ? ChevronsUpDown : direction === 'ASC' ? ArrowUp : ArrowDown;
    return <button type="button" className={cn('mg-u-sort', isCurrent && 'is-on')} onClick={() => onSort(column)}>{children}<Icon aria-hidden="true" /></button>;
}

export function CheckBox({ checked, onClick, label }: { checked: boolean | 'mixed'; onClick: () => void; label: string }) {
    return (
        <button type="button" role="checkbox" aria-checked={checked} aria-label={label} className="mg-u-check" onClick={onClick}>
            <span aria-hidden="true">{checked === 'mixed' ? <Minus /> : checked && <Check />}</span>
        </button>
    );
}
