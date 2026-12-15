import Papa from 'papaparse';
import type { CellValue } from 'exceljs';

/** Rows of the first sheet of an uploaded .xlsx, or of a .csv/.txt file, with every cell as a string. */
export type SheetRows = string[][];

/** Plain text of an ExcelJS cell value (rich text, formula results and hyperlinks included). */
function cellText(value: CellValue): string {
    if (value === null || value === undefined) return '';
    if (value instanceof Date) {
        // ExcelJS reads date cells as UTC midnight of the calendar day shown in Excel.
        return value.toISOString().slice(0, 10);
    }
    if (typeof value !== 'object') return String(value);
    if ('richText' in value) return value.richText.map((part) => part.text).join('');
    if ('result' in value) return cellText(value.result as CellValue);
    if ('text' in value) return String(value.text ?? '');
    return '';
}

async function readXlsxRows(file: File): Promise<SheetRows> {
    const mod = await import('exceljs');
    const ExcelJS = ((mod as { default?: typeof import('exceljs') }).default ?? mod) as typeof import('exceljs');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await file.arrayBuffer());
    const sheet = workbook.worksheets[0];
    if (!sheet) throw new Error('File tidak berisi sheet');
    const rows: SheetRows = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
        rows.push(Array.from({ length: row.cellCount }, (_, index) => cellText(row.getCell(index + 1).value)));
    });
    return rows;
}

async function readCsvRows(file: File): Promise<SheetRows> {
    const text = (await file.text()).replace(/^\uFEFF/, '');
    const parsed = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy' });
    return parsed.data;
}

/**
 * Read the first sheet of an uploaded spreadsheet. Supports .xlsx (via ExcelJS) and .csv/.txt.
 * The legacy binary .xls format is not supported: ask the user to save it as .xlsx.
 */
export async function readSpreadsheetRows(file: File): Promise<SheetRows> {
    if (/\.(csv|txt)$/i.test(file.name)) return readCsvRows(file);
    if (/\.xls$/i.test(file.name)) throw new Error('Format .xls tidak didukung. Simpan ulang file sebagai .xlsx lalu unggah lagi.');
    return readXlsxRows(file);
}

/** Header row to objects, like sheet_to_json with defval '': blank rows are skipped, missing cells are ''. */
export function rowsToObjects<T extends Record<string, string>>(rows: SheetRows): T[] {
    const [header = [], ...body] = rows;
    const keys = header.map((cell) => cell.trim());
    return body
        .filter((row) => row.some((cell) => cell.trim() !== ''))
        .map((row) => Object.fromEntries(keys.flatMap((key, index) => (key ? [[key, row[index] ?? '']] : []))) as T);
}
