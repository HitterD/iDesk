import { TriangleAlert } from 'lucide-react';
import { cn } from '@/lib/utils';
import { USER_VIEWS, USER_VIEW_KEYS, type UserView } from './user-views';

interface QuickViewsProps {
    value: UserView;
    /** From the server, for the current search, site and role. Missing while the first list loads. */
    counts: Record<string, number> | undefined;
    onChange: (view: UserView) => void;
}

export function QuickViews({ value, counts, onChange }: QuickViewsProps) {
    return (
        <div className="mg-u-views" role="group" aria-label="Tampilan cepat">
            {USER_VIEW_KEYS.map((key) => {
                const { label, countKey, needsAttention } = USER_VIEWS[key];
                const count = counts?.[countKey];
                const isAlert = Boolean(needsAttention && count);
                return (
                    <button key={key} type="button" aria-pressed={value === key} className={cn('mg-u-view', isAlert && 'is-alert')} onClick={() => onChange(key)}>
                        {isAlert && <TriangleAlert aria-hidden="true" />}{label}{' '}
                        {count !== undefined && <span>{count.toLocaleString('id-ID')}</span>}
                    </button>
                );
            })}
        </div>
    );
}
