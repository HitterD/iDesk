import type { HardwareCatalog } from '@/features/hardware-request/types';
import { categoryLabel } from '../../rules';

export const specOf = (item: HardwareCatalog): string => String((item.defaultSpecs as { spec?: string } | undefined)?.spec ?? '');
const fieldNames = (item: HardwareCatalog): string => (item.requiredFields ?? []).map((f) => (f as { label?: string }).label ?? '').filter(Boolean).join(', ');

interface CatalogRowProps {
    item: HardwareCatalog;
    switching: boolean;
    onToggle: (item: HardwareCatalog) => void;
    onEdit: (item: HardwareCatalog) => void;
    onDelete: (item: HardwareCatalog) => void;
}

/** One catalog item: order, code, name with its spec, category, the extra fields it asks for, and whether the form shows it. */
export function CatalogRow({ item, switching, onToggle, onEdit, onDelete }: CatalogRowProps) {
    const spec = specOf(item);
    const fields = fieldNames(item);
    return (
        <li className={`da-crow${item.active ? '' : ' is-hidden'}`}>
            <span className="da-mono">{item.displayOrder}</span>
            <span className="da-mono">{item.code}</span>
            <div><b>{item.name}</b>{spec && <small>{spec}</small>}{!item.active && <small className="da-hidden-tag">Tidak tampil di form</small>}</div>
            <span className="da-pk-cat">{categoryLabel(item.category)}</span>
            <span className="da-small">{fields || 'Tidak ada'}</span>
            <button
                type="button" role="switch" aria-checked={item.active} aria-label={`Tampil di form: ${item.name}`} className={`da-sw ${item.active ? 'is-on' : ''}`}
                disabled={switching} onClick={() => onToggle(item)}
            ><i /></button>
            <div className="da-row__acts">
                <button type="button" className="req-btn" aria-label={`Ubah ${item.name}`} onClick={() => onEdit(item)}>Ubah</button>
                <button type="button" className="req-btn" aria-label={`Hapus ${item.name}`} onClick={() => onDelete(item)}>Hapus</button>
            </div>
        </li>
    );
}
