import { describe, it, expect } from 'vitest';
import ExcelJS from 'exceljs';
import { readSpreadsheetRows, rowsToObjects } from '../readSpreadsheet';

async function xlsxFile(rows: unknown[][], name = 'users.xlsx'): Promise<File> {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Data');
    rows.forEach((row) => sheet.addRow(row));
    const buffer = await workbook.xlsx.writeBuffer();
    return new File([buffer as ArrayBuffer], name);
}

describe('readSpreadsheetRows', () => {
    it('reads the first sheet of an .xlsx file as strings, skipping blank rows', async () => {
        const file = await xlsxFile([['email', 'employeeId'], ['a@sja.co.id', 12345], [], ['b@sja.co.id', '']]);
        const rows = await readSpreadsheetRows(file);
        expect(rows).toEqual([['email', 'employeeId'], ['a@sja.co.id', '12345'], ['b@sja.co.id', '']]);
        expect(rowsToObjects(rows)).toEqual([
            { email: 'a@sja.co.id', employeeId: '12345' },
            { email: 'b@sja.co.id', employeeId: '' },
        ]);
    });

    it('reads CSV text and drops a UTF-8 BOM', async () => {
        const file = new File(['\uFEFFemail,fullName\na@sja.co.id,Ani\n\n'], 'users.csv');
        expect(rowsToObjects(await readSpreadsheetRows(file))).toEqual([{ email: 'a@sja.co.id', fullName: 'Ani' }]);
    });

    it('refuses the legacy .xls format with a clear message', async () => {
        await expect(readSpreadsheetRows(new File(['x'], 'old.xls'))).rejects.toThrow(/\.xls tidak didukung/);
    });
});
