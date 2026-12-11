import { useEffect, useId, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { columnCount, coveredCells, type SheetTable } from './sheetTable';
import { splitMessageTables } from './gfmTable';
import { cellTextColors, sheetCellStyle } from './sheetCellStyle';
import { registerSheet } from './sheetCopy';
import './sheet.css';

/**
 * Read-only sheet: Sheets-style row numbers, horizontal scroll inside its own box. Plain tables
 * show their first row as header; styled (Excel) tables show every row with its own cell format.
 */
export function SheetTableView({ table, className }: { table: SheetTable; className?: string }) {
    const key = useId();
    useEffect(() => registerSheet(key, table), [key, table]);
    const width = columnCount(table);
    const covered = coveredCells(table);
    const [header, ...body] = table.styled ? [null, ...table.rows] : table.rows;
    const rowLabel = table.styled ? table.rows.length : body.length;
    const cells = (row: SheetTable['rows'][number], r: number) => row.map((cell, c) => {
        if (covered.has(`${r}:${c}`)) return null;
        return <td key={c} data-r={r} data-c={c} colSpan={cell.colspan} rowSpan={cell.rowspan}
            className={cn(!table.styled && cell.bold && 'font-semibold', table.styled && cellTextColors(cell) && 'has-fg')} style={table.styled ? sheetCellStyle(cell) : undefined}>{cell.text}</td>;
    });
    return <div className={cn('sheet-wrap', className)} role="region" aria-label={`Tabel ${width} kolom × ${rowLabel} baris`} tabIndex={0}>
        <table className={cn('sheet-tbl', table.styled && 'is-styled')} data-sheet-key={key}>
            {header && <thead><tr><th className="sheet-rn" aria-hidden="true" data-copy-skip="" />
                {header.map((cell, i) => <th key={i} scope="col" data-r={0} data-c={i}>{cell.text}</th>)}</tr></thead>}
            <tbody>{body.map((row, index) => {
                const r = table.styled ? index : index + 1;
                return <tr key={r}><td className="sheet-rn" aria-hidden="true" data-copy-skip="">{index + 1}</td>{cells(row!, r)}</tr>;
            })}</tbody>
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
