/**
 * Test fixtures shaped like what Excel desktop (Windows) puts on the clipboard for a copied range:
 * `text/html` with an `.xlNN` style block and StartFragment comments, `text/plain` TSV of the
 * visible cells, and `image/png` (a picture of the range). Used by unit tests and the browser check.
 */

/** Excel's TSV: visible rows only, CRLF line ends, trailing CRLF. */
export const EXCEL_TSV = 'No\tBarang\tStok\r\n1\tKertas A4\t120\r\n3\tTinta Hitam\t15\r\n';

/**
 * Columns A..D where column C ("Rak") is hidden; row 3 is hidden by hand (`height=0`,
 * `display:none`), row 5 by `mso-height-source:userset;height:0` only.
 */
export const EXCEL_HTML = `<html xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta http-equiv=Content-Type content="text/html; charset=utf-8">
<meta name=ProgId content=Excel.Sheet>
<meta name=Generator content="Microsoft Excel 15">
<style>
<!--table
	{mso-displayed-decimal-separator:"\\,";
	mso-displayed-thousand-separator:"\\.";}
@page
	{margin:.75in .7in .75in .7in;}
td
	{padding-top:1px;
	color:black;
	font-size:11.0pt;
	font-family:Calibri, sans-serif;
	border:none;}
.xl65
	{font-weight:700;
	background:#4472C4;
	color:white;
	text-align:center;
	border:.5pt solid windowtext;}
.xl66
	{border:.5pt solid windowtext;}
.xl67
	{border:.5pt solid windowtext;
	background:#FFC7CE;
	color:#9C0006;}
-->
</style>
</head>
<body link="#0563C1" vlink="#954F72">
<table border=0 cellpadding=0 cellspacing=0 width=256 style='border-collapse:collapse;width:192pt'>
<!--StartFragment-->
 <col width=64 style='width:48pt'>
 <col width=96 style='mso-width-source:userset;mso-width-alt:3510;width:72pt'>
 <col width=0 style='display:none;mso-width-source:userset;mso-width-alt:0'>
 <col width=96 style='mso-width-source:userset;width:72pt'>
 <tr height=20 style='height:15.0pt'>
  <td height=20 class=xl65 width=64 style='height:15.0pt;width:48pt'>No</td>
  <td class=xl65 width=96 style='border-left:none;width:72pt'>Barang</td>
  <td class=xl65 width=0 style='display:none'>Rak</td>
  <td class=xl65 width=96 style='border-left:none;width:72pt'>Stok</td>
 </tr>
 <tr height=20 style='height:15.0pt'>
  <td height=20 class=xl66 align=right style='height:15.0pt;border-top:none'>1</td>
  <td class=xl66 style='border-top:none;border-left:none'>Kertas A4</td>
  <td class=xl66 style='display:none'>R-01</td>
  <td class=xl66 align=right style='border-top:none;border-left:none'>120</td>
 </tr>
 <tr height=0 style='display:none;mso-height-source:userset;mso-height-alt:0'>
  <td height=0 class=xl66 align=right style='border-top:none'>2</td>
  <td class=xl66 style='border-top:none;border-left:none'>Rahasia Tersembunyi</td>
  <td class=xl66 style='display:none'>R-02</td>
  <td class=xl66 align=right style='border-top:none;border-left:none'>99</td>
 </tr>
 <tr height=20 style='height:15.0pt'>
  <td height=20 class=xl67 align=right style='height:15.0pt;border-top:none'>3</td>
  <td class=xl67 style='border-top:none;border-left:none'>Tinta Hitam</td>
  <td class=xl67 style='display:none'>R-03</td>
  <td class=xl67 align=right style='border-top:none;border-left:none'>15</td>
 </tr>
 <tr style='mso-height-source:userset;height:0pt'>
  <td class=xl66 align=right style='border-top:none'>4</td>
  <td class=xl66 style='border-top:none;border-left:none'>Baris Filter</td>
  <td class=xl66 style='display:none'>R-04</td>
  <td class=xl66 align=right style='border-top:none;border-left:none'>7</td>
 </tr>
<!--EndFragment-->
</table>
</body>
</html>`;

/** Smallest valid PNG (1×1): the "picture of the range" Excel also puts on the clipboard. */
export const PNG_BYTES = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), ch => ch.charCodeAt(0));

export const excelPng = (): File => new File([PNG_BYTES], 'image.png', { type: 'image/png' });

/** Rows of a styled Excel table with `rows` × `columns` cells, alternating many fills (load / limit tests). */
export function excelSheetHtml(rows: number, columns: number): string {
    const fill = (r: number, c: number) => `#${(((r * 37 + c * 91) % 0xfff) * 0x1001 % 0xffffff).toString(16).padStart(6, '0').toUpperCase()}`;
    const body = Array.from({ length: rows }, (_, r) => `<tr height=20 style='height:15.0pt'>${Array.from({ length: columns }, (_, c) =>
        `<td style='background:${fill(r, c)};border:.5pt solid windowtext'>R${r + 1}C${c + 1}</td>`).join('')}</tr>`).join('\n');
    return `<html><body><table><!--StartFragment-->${body}<!--EndFragment--></table></body></html>`;
}

export function excelSheetTsv(rows: number, columns: number): string {
    return Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_, c) => `R${r + 1}C${c + 1}`).join('\t')).join('\r\n') + '\r\n';
}

export interface FakeClipboard { types: string[]; files: File[]; items: { kind: string; type: string; getAsFile: () => File | null }[]; getData: (type: string) => string }

/** A clipboardData stand-in carrying any of html / text / png, like Excel's. */
export function fakeClipboard(parts: { html?: string; text?: string; files?: File[] }): FakeClipboard {
    const files = parts.files ?? [];
    const strings: Record<string, string> = { ...(parts.html ? { 'text/html': parts.html } : {}), ...(parts.text ? { 'text/plain': parts.text } : {}) };
    return {
        types: [...Object.keys(strings), ...(files.length ? ['Files'] : [])],
        files,
        items: [
            ...Object.keys(strings).map(type => ({ kind: 'string', type, getAsFile: () => null })),
            ...files.map(file => ({ kind: 'file', type: file.type, getAsFile: () => file })),
        ],
        getData: type => strings[type] ?? '',
    };
}
