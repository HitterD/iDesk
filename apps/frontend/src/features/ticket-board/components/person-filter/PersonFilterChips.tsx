import { X } from 'lucide-react';
import type { PersonFilterModel } from '../../hooks/usePersonFilters';

interface PersonFilterChipsProps {
    model: PersonFilterModel;
}

/** Active Pemohon / PIC selections, removable one by one. */
export function PersonFilterChips({ model }: PersonFilterChipsProps) {
    const groups = [
        { key: 'Pemohon', kind: model.requester },
        { key: 'PIC', kind: model.pic },
    ];
    const chips = groups.flatMap(({ key, kind }) => kind.selected.map((id) => ({ key, id, kind })));
    if (chips.length === 0) return null;
    return (
        <>
            {chips.map(({ key, id, kind }) => {
                const name = kind.nameOf(id);
                return (
                    <span key={`${key}:${id}`} className="pf-chip">
                        <span>{key}</span><b>{name}</b>
                        <button type="button" aria-label={`Hapus filter ${key} ${name}`}
                            onClick={() => kind.onChange(kind.selected.filter((v) => v !== id))}>
                            <X aria-hidden="true" />
                        </button>
                    </span>
                );
            })}
        </>
    );
}
