import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { columnCount, type SheetTable } from './sheetTable';
import { splitMessageTables } from './gfmTable';
import './sheet.css';

/** Read-only sheet: header row, Sheets-style row numbers, horizontal scroll inside its own box. */
export function SheetTableView({ table, className }: { table: SheetTable; className?: string }) {
    const width = columnCount(table);
    const [header, ...body] = table.rows;
    return <div className={cn('sheet-wrap', className)} role="region" aria-label={`Tabel ${width} kolom × ${body.length} baris`} tabIndex={0}>
        <table className="sheet-tbl">
            <thead><tr><th className="sheet-rn" aria-hidden="true" />{header.map((cell, i) => <th key={i} scope="col">{cell.text}</th>)}</tr></thead>
            <tbody>{body.map((row, r) => <tr key={r}>
                <td className="sheet-rn" aria-hidden="true">{r + 1}</td>
                {row.map((cell, i) => <td key={i} className={cn(cell.bold && 'font-semibold')}>{cell.text}</td>)}
            </tr>)}</tbody>
        </table>
    </div>;
}

/**
 * Message body with GFM tables rendered as sheets and every other part rendered by `renderText`
 * (mentions, plain text). Messages without a table produce exactly one text segment.
 */
export function MessageWithTables({ content, renderText }: { content: string; renderText: (text: string, key: string) => ReactNode }) {
    return <>{splitMessageTables(content).map((segment, index) => segment.kind === 'table'
        ? <SheetTableView key={`t${index}`} table={segment.table} />
        : renderText(segment.text, `s${index}`))}</>;
}
