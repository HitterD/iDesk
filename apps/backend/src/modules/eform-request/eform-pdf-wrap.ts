/**
 * Text that wraps in full instead of spilling or truncating: every cell, box, and table row grows to fit its complete
 * text and continues onto a new page through `PageFlow` whenever it would reach the footer/bottom margin.
 */
type PdfDoc = PDFKit.PDFDocument;

const PAD_Y = 3;
const MIN_ROW_H = 14;
const LABEL_W = 59;
const CELL_PAD_X = 6;
const BOX_PAD_Y = 7;
const LINE = '#000000';
const MUTED = '#64748B';

export interface PageFlow {
  limit: number;
  contTop: number;
  nextPage: () => number;
}

export interface GridCell {
  label: string;
  value: string;
  bold?: boolean;
  /** Placeholder style ("Diisi oleh ICT"): italic grey. */
  muted?: boolean;
}

/** A row of the table; without `right` the left cell spans the whole width. */
export interface GridRow {
  left: GridCell;
  right?: GridCell;
}

const fontOf = (cell: GridCell): string => (cell.muted ? 'Helvetica-Oblique' : cell.bold ? 'Helvetica-Bold' : 'Helvetica');

/** Height of `text` wrapped to `width` at the font currently set on `doc`. */
export const measureText = (doc: PdfDoc, text: string, width: number): number => doc.heightOfString(text, { width });

function valueWidth(cellWidth: number): number {
  return cellWidth - LABEL_W - CELL_PAD_X;
}

function cellHeight(doc: PdfDoc, cell: GridCell, cellWidth: number, fontSize: number): number {
  doc.font(fontOf(cell)).fontSize(fontSize);
  return measureText(doc, cell.value, valueWidth(cellWidth)) + PAD_Y * 2 - 1;
}

function drawCell(doc: PdfDoc, cell: GridCell, x: number, y: number, cellWidth: number, fontSize: number): void {
  doc.font('Helvetica').fontSize(fontSize).fillColor(LINE).text(cell.label, x + CELL_PAD_X, y + PAD_Y, { width: LABEL_W - 2, lineBreak: false });
  doc.font(fontOf(cell)).fontSize(fontSize).fillColor(cell.muted ? MUTED : LINE)
    .text(cell.value, x + LABEL_W + CELL_PAD_X, y + PAD_Y, { width: valueWidth(cellWidth) });
  doc.fillColor(LINE);
}

function drawGridSlice(
  doc: PdfDoc, x: number, y: number, width: number,
  rows: GridRow[], heights: number[], fontSize: number,
): number {
  const half = width / 2;
  const total = heights.reduce((sum, h) => sum + h, 0);
  doc.lineWidth(0.75).rect(x, y, width, total).stroke(LINE);

  let rowY = y;
  rows.forEach((row, i) => {
    if (i > 0) doc.moveTo(x, rowY).lineTo(x + width, rowY).stroke(LINE);
    if (row.right) doc.moveTo(x + half, rowY).lineTo(x + half, rowY + heights[i]).stroke(LINE);
    drawCell(doc, row.left, x, rowY, row.right ? half : width, fontSize);
    if (row.right) drawCell(doc, row.right, x + half, rowY, half, fontSize);
    rowY += heights[i];
  });
  return y + total;
}

/**
 * Two-column field table. Each row grows to fit its tallest full value. Returns the y below the table.
 * When `flow` is given and rows exceed `flow.limit`, completed rows are framed on the current page and the rest
 * continue in a fresh bordered grid on the next page.
 */
export function drawFieldGrid(
  doc: PdfDoc, x: number, y: number, width: number, rows: GridRow[], fontSize = 8, flow?: PageFlow,
): number {
  const half = width / 2;
  const heights = rows.map((row) => Math.max(
    MIN_ROW_H,
    cellHeight(doc, row.left, row.right ? half : width, fontSize),
    row.right ? cellHeight(doc, row.right, half, fontSize) : 0,
  ));
  if (!flow) return drawGridSlice(doc, x, y, width, rows, heights, fontSize);

  let curY = y;
  let start = 0;
  let sliceH = 0;
  for (let i = 0; i < rows.length; i++) {
    if (curY + sliceH + heights[i] > flow.limit && i > start) {
      drawGridSlice(doc, x, curY, width, rows.slice(start, i), heights.slice(start, i), fontSize);
      curY = flow.nextPage();
      start = i;
      sliceH = 0;
    }
    sliceH += heights[i];
  }
  return drawGridSlice(doc, x, curY, width, rows.slice(start), heights.slice(start), fontSize);
}

/** Height a bordered box needs for `text`; lets boxes side by side share the taller one. */
export function boxHeight(doc: PdfDoc, text: string, width: number, fontSize = 7.5, font = 'Helvetica', minH = 15): number {
  doc.font(font).fontSize(fontSize);
  return Math.max(minH, measureText(doc, text, width - CELL_PAD_X * 2) + BOX_PAD_Y);
}

/** A bordered value box whose height follows the wrapped text in full. Returns the box height. */
export function drawWrappedBox(
  doc: PdfDoc, text: string, x: number, y: number, width: number,
  opts: { fontSize?: number; font?: string; color?: string; minH?: number } = {},
): number {
  const { fontSize = 7.5, font = 'Helvetica', color = LINE, minH = 15 } = opts;
  const height = boxHeight(doc, text, width, fontSize, font, minH);
  doc.lineWidth(0.6).rect(x, y, width, height).stroke(LINE);
  doc.font(font).fontSize(fontSize).fillColor(color).text(text, x + CELL_PAD_X, y + 3.5, { width: width - CELL_PAD_X * 2 });
  doc.fillColor(LINE);
  return height;
}

/**
 * Centred text that ends where a single line at `y` would end and grows upwards, for a value written on a signature
 * line: what is below never moves. Text taller than `maxHeight` is printed smaller, in full.
 */
export function drawTextEndingAt(
  doc: PdfDoc, text: string, x: number, y: number, width: number,
  { fontSize, minFontSize, maxHeight }: { fontSize: number; minFontSize: number; maxHeight: number },
): void {
  const bottom = y + doc.fontSize(fontSize).heightOfString('A', { width });
  let size = fontSize;
  while (size > minFontSize && doc.fontSize(size).heightOfString(text, { width }) > maxHeight) size -= 0.5;
  doc.fontSize(size);
  doc.text(text, x, bottom - doc.heightOfString(text, { width }), { width, align: 'center' });
  doc.fontSize(fontSize);
}

/** Splits `text` into visual lines guaranteed to fit inside `maxWidth` with the current font on `doc`. */
function wrapTextLines(doc: PdfDoc, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    if (!para) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const token of para.split(/(\s+)/)) {
      if (!token) continue;
      const candidate = current + token;
      if (doc.widthOfString(candidate) <= maxWidth) {
        current = candidate;
        continue;
      }
      if (current.trimEnd()) {
        lines.push(current.trimEnd());
        current = token.trimStart();
      } else {
        current = token;
      }
      while (doc.widthOfString(current) > maxWidth && current.length > 1) {
        let cut = current.length - 1;
        while (cut > 1 && doc.widthOfString(current.slice(0, cut)) > maxWidth) cut--;
        lines.push(current.slice(0, cut));
        current = current.slice(cut);
      }
    }
    lines.push(current.trimEnd());
  }
  return lines;
}

/**
 * Draws a bordered box that paginates cleanly across pages when `text` exceeds `flow.limit`.
 * Returns the y coordinate below the final box slice.
 */
export function drawPaginatedBox(
  doc: PdfDoc, text: string, x: number, y: number, width: number,
  opts: { fontSize?: number; font?: string; color?: string; minH?: number; flow: PageFlow; onPageBreak?: (newY: number) => void },
): number {
  const { fontSize = 7.5, font = 'Helvetica', color = LINE, minH = 15, flow, onPageBreak } = opts;
  const fullH = boxHeight(doc, text, width, fontSize, font, minH);
  if (y + fullH <= flow.limit) {
    return y + drawWrappedBox(doc, text, x, y, width, { fontSize, font, color, minH });
  }

  doc.font(font).fontSize(fontSize);
  const innerW = width - CELL_PAD_X * 2;
  const lines = wrapTextLines(doc, text, innerW);
  const lineH = doc.currentLineHeight(true);
  let curY = y;
  let idx = 0;

  while (idx < lines.length) {
    const maxLines = Math.floor((flow.limit - curY - BOX_PAD_Y) / lineH);
    if (maxLines < 1) {
      curY = flow.nextPage();
      onPageBreak?.(curY);
      continue;
    }
    doc.font(font).fontSize(fontSize);
    const sliceCount = Math.min(maxLines, lines.length - idx);
    const chunk = lines.slice(idx, idx + sliceCount).join('\n');
    const sliceMinH = idx === 0 && sliceCount === lines.length ? minH : 14;
    const sliceH = Math.max(sliceMinH, measureText(doc, chunk, innerW) + BOX_PAD_Y);
    if (curY + sliceH > flow.limit && sliceCount > 1) {
      const tighterCount = sliceCount - 1;
      const tighter = lines.slice(idx, idx + tighterCount).join('\n');
      curY += drawWrappedBox(doc, tighter, x, curY, width, { fontSize, font, color, minH: 14 });
      idx += tighterCount;
      if (idx < lines.length) {
        curY = flow.nextPage();
        onPageBreak?.(curY);
      }
      continue;
    }
    curY += drawWrappedBox(doc, chunk, x, curY, width, { fontSize, font, color, minH: sliceMinH });
    idx += sliceCount;
    if (idx < lines.length) {
      curY = flow.nextPage();
      onPageBreak?.(curY);
    }
  }
  return curY;
}

export interface TableColumn { width: number; value: (row: Record<string, string>) => string; bold?: boolean; center?: boolean }

function rowHeight(doc: PdfDoc, columns: TableColumn[], row: Record<string, string>, fontSize: number): number {
  return Math.max(MIN_ROW_H, ...columns.map((col) => {
    doc.font(col.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize);
    return measureText(doc, col.value(row), col.width - 8) + 7;
  }));
}

function drawTableRow(
  doc: PdfDoc, x: number, y: number, columns: TableColumn[],
  row: Record<string, string>, height: number, zebraIdx: number, fontSize: number,
): void {
  const totalW = columns.reduce((sum, col) => sum + col.width, 0);
  doc.rect(x, y, totalW, height).fillAndStroke(zebraIdx % 2 === 0 ? '#ffffff' : '#f8fafc', LINE);
  let colX = x;
  columns.forEach((col) => {
    doc.font(col.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize).fillColor(LINE)
      .text(col.value(row), colX + 4, y + 3.5, { width: col.width - 8, align: col.center ? 'center' : 'left' });
    colX += col.width;
  });
}

/** Table rows with wrapped cells (NAS folders): every row grows to fit its full text and paginates cleanly with repeated headers. */
export function drawWrappedRows(
  doc: PdfDoc, x: number, y: number, columns: TableColumn[], rows: Record<string, string>[],
  fontSize = 7, flow?: PageFlow, headerRows?: Record<string, string>[],
): number {
  let rowY = y;
  rows.forEach((row, idx) => {
    const height = rowHeight(doc, columns, row, fontSize);
    if (flow && rowY + height > flow.limit) {
      rowY = flow.nextPage();
      if (headerRows?.length) {
        headerRows.forEach((hdr, hIdx) => {
          const hdrH = rowHeight(doc, columns, hdr, fontSize);
          drawTableRow(doc, x, rowY, columns, hdr, hdrH, hIdx, fontSize);
          rowY += hdrH;
        });
      }
    }
    drawTableRow(doc, x, rowY, columns, row, height, idx, fontSize);
    rowY += height;
  });
  return rowY;
}
