import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import type { CatalogField } from '../../rules';

const FIELD_TYPES: Array<[CatalogField['type'], string]> = [['text', 'Teks'], ['number', 'Angka'], ['select', 'Pilihan']];
const slug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

interface FieldEditorProps {
    fields: CatalogField[];
    errors: Array<string | undefined>;
    onChange: (fields: CatalogField[]) => void;
}

/** The extra questions the request form asks when this item is picked, one card each, in the order the form shows them. */
export function FieldEditor({ fields, errors, onChange }: FieldEditorProps) {
    const setField = (index: number, change: Partial<CatalogField>) => onChange(fields.map((f, i) => (i === index ? { ...f, ...change } : f)));
    const move = (index: number, step: -1 | 1) => {
        const next = [...fields];
        [next[index], next[index + step]] = [next[index + step], next[index]];
        onChange(next);
    };
    return (
        <div className="ce-fields">
            {fields.length === 0 && <p className="req-dialog__hint">Belum ada isian tambahan. Pemohon hanya memilih barang ini tanpa menjawab pertanyaan lain.</p>}
            {fields.map((field, index) => (
                <fieldset key={index} className={`ce-field${errors[index] ? ' has-error' : ''}`}>
                    <legend className="sr-only">Isian {index + 1}</legend>
                    <div className="ce-field__top">
                        <input aria-label={`Nama isian ${index + 1}`} placeholder="Pertanyaan, contoh: Ukuran layar" value={field.label}
                            onChange={(e) => setField(index, { label: e.target.value, key: field.key || slug(e.target.value) })} />
                        <div className="ce-field__tools">
                            <button type="button" className="req-btn req-btn--ghost" aria-label={`Naikkan isian ${index + 1}`} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp aria-hidden="true" /></button>
                            <button type="button" className="req-btn req-btn--ghost" aria-label={`Turunkan isian ${index + 1}`} disabled={index === fields.length - 1} onClick={() => move(index, 1)}><ArrowDown aria-hidden="true" /></button>
                            <button type="button" className="req-btn req-btn--ghost" aria-label={`Hapus isian ${index + 1}`} onClick={() => onChange(fields.filter((_, i) => i !== index))}><Trash2 aria-hidden="true" /></button>
                        </div>
                    </div>
                    <div className="ce-field__row">
                        <select aria-label={`Tipe isian ${index + 1}`} value={field.type} onChange={(e) => setField(index, { type: e.target.value as CatalogField['type'] })}>
                            {FIELD_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                        <label className="ce-req"><input type="checkbox" checked={field.required} onChange={(e) => setField(index, { required: e.target.checked })} />Wajib dijawab</label>
                    </div>
                    {field.type === 'select' && (
                        <input aria-label={`Opsi isian ${index + 1}`} placeholder="Opsi, pisahkan dengan koma: 14 inci, 15 inci" value={(field.options ?? []).join(', ')}
                            onChange={(e) => setField(index, { options: e.target.value.split(',').map((o) => o.trim()).filter(Boolean) })} />
                    )}
                    {errors[index] && <p className="ce-err">{errors[index]}</p>}
                </fieldset>
            ))}
            <button type="button" className="req-btn ce-add" onClick={() => onChange([...fields, { key: '', label: '', type: 'text', required: false }])}>Tambah isian</button>
        </div>
    );
}
