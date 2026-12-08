import { Table2, X } from 'lucide-react';
import { SheetTableView } from './SheetTableView';
import { bodyRowCount, columnCount, type SheetTable } from './sheetTable';

/** Pasted-table block above a composer: size summary, sheet preview and a remove button. */
export function SheetTablePreview({ table, onRemove }: { table: SheetTable; onRemove: () => void }) {
    return <div className="sheet-preview">
        <div className="sheet-preview-h">
            <Table2 aria-hidden="true" />
            <b>Tabel {columnCount(table)} kolom × {bodyRowCount(table)} baris</b>
            <span>dari Excel/Sheets</span>
            <button type="button" aria-label="Hapus tabel dari pesan" title="Hapus tabel dari pesan" onClick={onRemove}><X className="h-3.5 w-3.5" /></button>
        </div>
        <SheetTableView table={table} />
    </div>;
}
