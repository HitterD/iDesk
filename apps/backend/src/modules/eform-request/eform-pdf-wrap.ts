/**
 * Text that wraps instead of spilling: every printed answer sits in a cell whose height follows its text, so a long
 * department or folder path never crosses a border or overwrites the neighbouring column.
 */
type PdfDoc = PDFKit.PDFDocument;

const PAD_Y = 3;
/** One cell never grows past this; a longer answer ends in an ellipsis. Keeps the form on one page. */
const CELL_MAX_H = 36;
const BOX_MAX_H = 120;
const ROW_MAX_H = 24;
const MIN_ROW_H = 14;
const LABEL_W = 59;
const CELL_PAD_X = 6;
const LINE = '#000000';
const MUTED = '#64748B';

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
  return Math.min(measureText(doc, cell.value, valueWidth(cellWidth)), CELL_MAX_H) + PAD_Y * 2 - 1;
}

function drawCell(doc: PdfDoc, cell: GridCell, x: number, y: number, cellWidth: number, fontSize: number): void {
  doc.font('Helvetica').fontSize(fontSize).fillColor(LINE).text(cell.label, x + CELL_PAD_X, y + PAD_Y, { width: LABEL_W - 2, lineBreak: false });
  doc.font(fontOf(cell)).fontSize(fontSize).fillColor(cell.muted ? MUTED : LINE)
    .text(cell.value, x + LABEL_W + CELL_PAD_X, y + PAD_Y, { width: valueWidth(cellWidth), height: CELL_MAX_H, ellipsis: true });
  doc.fillColor(LINE);
}

/**
 * Two-column field table. Each row is as tall as its tallest value. Returns the y below the table.
 * Rows are measured first so the outer frame and the centre line are drawn once, at the final height.
 */
export function drawFieldGrid(doc: PdfDoc, x: number, y: number, width: number, rows: GridRow[], fontSize = 8): number {
  const half = width / 2;
  const heights = rows.map((row) => Math.max(
    MIN_ROW_H,
    cellHeight(doc, row.left, row.right ? half : width, fontSize),
    row.right ? cellHeight(doc, row.right, half, fontSize) : 0,
  ));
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

const BOX_PAD_Y = 7;

/** Height a bordered box needs for `text`; lets boxes side by side share the taller one. */
export function boxHeight(doc: PdfDoc, text: string, width: number, fontSize = 7.5, font = 'Helvetica', minH = 15): number {
  doc.font(font).fontSize(fontSize);
  return Math.min(BOX_MAX_H, Math.max(minH, measureText(doc, text, width - CELL_PAD_X * 2) + BOX_PAD_Y));
}

/** A bordered value box whose height follows the wrapped text. Returns the box height. */
export function drawWrappedBox(
  doc: PdfDoc, text: string, x: number, y: number, width: number,
  opts: { fontSize?: number; font?: string; color?: string; minH?: number } = {},
): number {
  const { fontSize = 7.5, font = 'Helvetica', color = LINE, minH = 15 } = opts;
  const height = boxHeight(doc, text, width, fontSize, font, minH);
  doc.lineWidth(0.6).rect(x, y, width, height).stroke(LINE);
  doc.fillColor(color).text(text, x + CELL_PAD_X, y + 3.5, { width: width - CELL_PAD_X * 2, height: height - BOX_PAD_Y + 3.5, ellipsis: true });
  doc.fillColor(LINE);
  return height;
}

export interface TableColumn { width: number; value: (row: Record<string, string>) => string; bold?: boolean; center?: boolean }

/** Table rows with wrapped cells (NAS folders): a row grows with its longest cell. Returns the y below the table. */
export function drawWrappedRows(
  doc: PdfDoc, x: number, y: number, columns: TableColumn[], rows: Record<string, string>[], fontSize = 7,
): number {
  let rowY = y;
  rows.forEach((row, idx) => {
    const inner = (col: TableColumn) => col.width - 8;
    const height = Math.max(MIN_ROW_H, ...columns.map((col) => {
      doc.font(col.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize);
      return Math.min(measureText(doc, col.value(row), inner(col)), ROW_MAX_H) + 7;
    }));
    const totalW = columns.reduce((sum, col) => sum + col.width, 0);
    doc.rect(x, rowY, totalW, height).fillAndStroke(idx % 2 === 0 ? '#ffffff' : '#f8fafc', LINE);
    let colX = x;
    columns.forEach((col) => {
      doc.font(col.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize).fillColor(LINE)
        .text(col.value(row), colX + 4, rowY + 3.5, { width: inner(col), height: height - 7, ellipsis: true, align: col.center ? 'center' : 'left' });
      colX += col.width;
    });
    rowY += height;
  });
  return rowY;
}
