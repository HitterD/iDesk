import { Eye, EyeOff } from 'lucide-react';
import { categoryLabel, type CatalogDraft } from '../../rules';

/** How the request form shows this item to a requester, updated as the dialog is filled. */
export function CatalogPreview({ draft }: { draft: CatalogDraft }) {
    const asked = draft.fields.filter((f) => f.label.trim());
    return (
        <aside className="ce-preview" aria-label="Pratinjau di form permintaan">
            <span className="ce-preview__head">{draft.active ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
                {draft.active ? 'Begini tampilnya di form permintaan' : 'Tidak tampil di form permintaan'}</span>
            <div className={`ce-preview__card${draft.active ? '' : ' is-hidden'}`}>
                <b>{draft.name.trim() || 'Nama barang'}</b>
                <span>{categoryLabel(draft.category)}{draft.spec.trim() ? ` · ${draft.spec.trim()}` : ''}</span>
                {asked.map((f) => (
                    <label key={f.key || f.label} className="ce-preview__q">
                        <span>{f.label}{f.required && <em> *</em>}</span>
                        {f.type === 'select'
                            ? <select disabled tabIndex={-1}><option>{(f.options ?? [])[0] ?? 'Pilih'}</option></select>
                            : <input disabled tabIndex={-1} placeholder={f.type === 'number' ? '0' : 'Jawaban pemohon'} />}
                    </label>
                ))}
            </div>
        </aside>
    );
}
