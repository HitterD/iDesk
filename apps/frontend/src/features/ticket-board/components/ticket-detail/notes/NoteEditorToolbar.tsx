import type { ComponentType } from 'react';
import { useEditorState, type Editor } from '@tiptap/react';
import { BetweenHorizontalEnd, BetweenVerticalEnd, Bold, Check, Code, ImagePlus, List, ListTodo, Minus, PanelTop, Table2, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';

const IMAGE_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp';
const NEW_TABLE = { rows: 3, cols: 3, withHeaderRow: true };

type Icon = ComponentType<{ 'aria-hidden'?: boolean }>;
interface Action { label: string; icon: Icon; run: () => void; danger?: boolean; enabled?: boolean }

function ToolButton({ action, disabled }: { action: Action; disabled: boolean }) {
    const Glyph = action.icon;
    return <button type="button" className={cn('ws-tb', action.danger && 'is-danger')} title={action.label} disabled={disabled || action.enabled === false}
        onMouseDown={event => event.preventDefault()} onClick={action.run}><Glyph aria-hidden />{action.label}</button>;
}

interface Props { editor: Editor | null; disabled: boolean; dirty: boolean; saving: boolean; onImage: (file?: File) => void }

/** Format toolbar + contextual table bar (shown while the caret is inside a table). */
export function NoteEditorToolbar({ editor, disabled, dirty, saving, onImage }: Props) {
    const state = useEditorState({ editor, selector: ({ editor: current }) => ({
        inTable: Boolean(current?.isActive('table')),
        canDeleteRow: Boolean(current?.can().deleteRow()),
        canDeleteColumn: Boolean(current?.can().deleteColumn()),
    }) });
    const chain = () => editor!.chain().focus();
    const format: Action[] = [
        { label: 'Tebal', icon: Bold, run: () => chain().toggleBold().run() },
        { label: 'Daftar', icon: List, run: () => chain().toggleBulletList().run() },
        { label: 'Checklist', icon: ListTodo, run: () => chain().toggleTaskList().run() },
        { label: 'Kode', icon: Code, run: () => chain().toggleCodeBlock().run() },
    ];
    const table: Action[] = [
        { label: 'Tambah baris', icon: BetweenHorizontalEnd, run: () => chain().addRowAfter().run() },
        { label: 'Hapus baris', icon: Minus, run: () => chain().deleteRow().run(), enabled: state?.canDeleteRow },
        { label: 'Tambah kolom', icon: BetweenVerticalEnd, run: () => chain().addColumnAfter().run() },
        { label: 'Hapus kolom', icon: Minus, run: () => chain().deleteColumn().run(), enabled: state?.canDeleteColumn },
        { label: 'Toggle header', icon: PanelTop, run: () => chain().toggleHeaderRow().run() },
    ];
    const off = disabled || !editor;
    return <>
        <div className="ws-toolbar" role="toolbar" aria-label="Format dokumen">
            {format.map(action => <ToolButton key={action.label} action={action} disabled={off} />)}
            <span className="ws-tb-sep" aria-hidden="true" />
            <ToolButton action={{ label: 'Tambah tabel', icon: Table2, run: () => chain().insertTable(NEW_TABLE).run() }} disabled={off} />
            <label className={cn('ws-tb', off ? 'pointer-events-none opacity-45' : 'cursor-pointer')}>
                <ImagePlus aria-hidden="true" />Tambah gambar
                <input aria-label="Tambah gambar dokumen" type="file" accept={IMAGE_ACCEPT} className="sr-only" disabled={off}
                    onChange={event => { onImage(event.target.files?.[0]); event.target.value = ''; }} />
            </label>
            <span className="ws-status ml-auto" role="status">
                {saving ? 'Menyimpan…' : dirty ? <><i className="is-dirty" aria-hidden="true" />Belum disimpan</> : <><Check aria-hidden="true" />Tersimpan</>}
            </span>
        </div>
        {state?.inTable && !off && <div className="ws-toolbar is-table" role="toolbar" aria-label="Aksi tabel">
            <span className="ws-tb-label"><Table2 aria-hidden="true" />Tabel</span>
            {table.map(action => <ToolButton key={action.label} action={action} disabled={off} />)}
            <span className="ml-auto" />
            <ToolButton action={{ label: 'Hapus tabel', icon: Trash2, run: () => chain().deleteTable().run(), danger: true }} disabled={off} />
        </div>}
    </>;
}
