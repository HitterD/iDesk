/**
 * Tries "Berikan akses" printing on real scans and photos of signed E-Forms, with made-up access data.
 *
 *     node scripts/eform-scan-samples.mjs ["folder with scans"]
 *
 * It runs the very code of the app: the browser's position finder and the server's printing. For every file it says
 * whether the data is printed on the scan or the document would become two pages (and why), and writes a report with
 * pictures to check by eye. Nothing is uploaded and nothing in the folder with the scans is changed.
 * Needs `npm ci` in apps/backend and apps/frontend.
 */
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BACKEND = join(ROOT, 'apps/backend');
const FRONTEND = join(ROOT, 'apps/frontend');
const fromBackend = createRequire(join(BACKEND, 'package.json'));
const fromFrontend = createRequire(join(FRONTEND, 'package.json'));

const DEFAULT_FOLDER = join(homedir(), 'Downloads', 'Scan E-Form VPN', '2 Hasil scan dan foto');
const MIME = { '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };
/** Same as the browser (`readSignedForm.ts`). */
const SHORT_SIDE_PX = 1654;
const REPORT_DPI = 150;
/** More than this many in two pages: the rules are too strict for the office's own scanners (uji-cetak.md, part 5). */
const TWO_PAGE_LIMIT = 1 / 3;
const SAMPLE = { number: 'F/ICT/04/0000', server: '203.0.113.24', username: 'contoh.vpn', password: 'Fiktif#2027-Uji', grantedBy: 'CONTOH ICT' };

const sharp = fromBackend('sharp');
const { createCanvas } = fromFrontend('@napi-rs/canvas');
const zxing = fromFrontend('@zxing/library');

/** The app's own TypeScript, bundled as it is. */
async function appCode() {
    const { build } = fromFrontend('esbuild');
    const outfile = join(BACKEND, 'node_modules', '.cache', 'eform-scan-samples.cjs');
    const source = (path) => JSON.stringify(join(ROOT, path).replaceAll('\\', '/'));
    await build({
        stdin: {
            contents: `export { findFormCells } from ${source('apps/frontend/src/features/ticket-board/components/request-flow/formPosition/findPosition.ts')};
                export { printOnScan } from ${source('apps/backend/src/modules/request-flow/pdf/signed-form-overlay.ts')};
                export { loadSignedScan } from ${source('apps/backend/src/modules/request-flow/pdf/signed-form-source.ts')};
                export { PDFDocument } from 'pdf-lib';`,
            resolveDir: BACKEND, loader: 'ts',
        },
        bundle: true, platform: 'node', format: 'cjs', outfile, external: ['sharp', '@nestjs/common'], logLevel: 'error',
    });
    return createRequire(import.meta.url)(outfile);
}

async function openPdf(bytes) {
    const base = dirname(fromFrontend.resolve('pdfjs-dist/package.json'));
    const pdfjs = await import(pathToFileURL(join(base, 'legacy/build/pdf.mjs')).href);
    const folder = (name) => `${join(base, name).replaceAll('\\', '/')}/`;
    return pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0, disableFontFace: true, standardFontDataUrl: folder('standard_fonts') }).promise;
}

async function drawPage(doc, number, scaleFor) {
    const page = await doc.getPage(number);
    const viewport = page.getViewport({ scale: scaleFor(page.getViewport({ scale: 1 })) });
    const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height));
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: context, viewport }).promise;
    return canvas;
}

/** The scan's pages as the browser shows them to the position finder. */
async function pagesOf(bytes, mimeType) {
    if (mimeType !== 'application/pdf') {
        const upright = await sharp(bytes).rotate().toBuffer();
        const { width, height } = await sharp(upright).metadata();
        const { data, info } = await sharp(upright).resize(width < height ? { width: SHORT_SIDE_PX } : { height: SHORT_SIDE_PX }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        return [{ data: new Uint8ClampedArray(data), width: info.width, height: info.height }];
    }
    const doc = await openPdf(bytes);
    const pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
        const canvas = await drawPage(doc, n, (size) => SHORT_SIDE_PX / Math.min(size.width, size.height));
        pages.push(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height));
    }
    await doc.destroy();
    return pages;
}

function readQr({ data, width, height }) {
    const gray = new Uint8ClampedArray(width * height);
    for (let i = 0, j = 0; i < gray.length; i++, j += 4) gray[i] = (data[j] * 77 + data[j + 1] * 150 + data[j + 2] * 29) >> 8;
    try {
        const source = new zxing.RGBLuminanceSource(gray, width, height);
        return new zxing.QRCodeReader().decode(new zxing.BinaryBitmap(new zxing.HybridBinarizer(source)), new Map([[zxing.DecodeHintType.TRY_HARDER, true]])).getText();
    } catch { return null; }
}

/** First as a VPN form (with access rows), then as any other form. */
function locate(app, pages) {
    for (const withAccess of [true, false]) {
        for (const [index, page] of pages.entries()) {
            const cells = app.findFormCells(page, withAccess);
            if (cells) return { position: { page: index, ...cells }, withAccess };
        }
    }
    return null;
}

async function trySample(app, folder, name, out) {
    const bytes = readFileSync(join(folder, name));
    const mimeType = MIME[extname(name).toLowerCase()];
    const row = { name, qr: null, result: '2 halaman', reason: '', kind: '', ms: 0, picture: null };
    const { doc, digitallySigned } = await app.loadSignedScan([{ bytes, mimeType }]);
    const pages = await pagesOf(bytes, mimeType);
    row.qr = pages.map(readQr).find(Boolean) ?? null;
    if (digitallySigned) return { ...row, reason: 'DIGITALLY_SIGNED' };
    const started = performance.now();
    const found = locate(app, pages);
    row.ms = Math.round(performance.now() - started);
    if (!found) return { ...row, reason: 'NO_POSITION' };
    row.kind = found.withAccess ? 'VPN' : 'jenis lain';
    const today = new Date().toISOString().slice(0, 10).split('-').reverse().join('-');
    const text = (number) => ({
        ...(number ? { number: SAMPLE.number } : {}), ...(found.withAccess ? { access: { server: SAMPLE.server, username: SAMPLE.username, password: SAMPLE.password } } : {}),
        grantedOn: today, grantedBy: SAMPLE.grantedBy,
    });
    // The number too when its cell was found; a cut-off header only matters for a paper that has no number yet.
    const problem = await app.printOnScan(doc, found.position, text(Boolean(found.position.number)));
    if (problem) return { ...row, reason: problem };
    const stem = name.replace(/[^\w.-]+/g, '_');
    const printed = Buffer.from(await doc.save());
    writeFileSync(join(out, `${stem}.pdf`), printed);
    const opened = await openPdf(printed);
    const canvas = await drawPage(opened, found.position.page + 1, () => REPORT_DPI / 72);
    writeFileSync(join(out, `${stem}.png`), canvas.toBuffer('image/png'));
    await opened.destroy();
    return { ...row, result: 'di atas scan', reason: found.position.number ? '' : 'sel nomor tidak terbaca (2 halaman bila form belum bernomor)', picture: `${stem}.png` };
}

const escape = (value) => String(value ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function report(rows, summary) {
    const line = (r) => `<tr><td>${escape(r.name)}</td><td class="${r.picture ? 'ok' : 'two'}">${r.result}</td><td>${escape(r.reason)}</td><td>${escape(r.kind)}</td><td>${escape(r.qr ?? 'tidak terbaca')}</td><td>${r.ms}</td></tr>`;
    const figure = (r) => `<figure><figcaption>${escape(r.name)}</figcaption><img loading="lazy" src="${encodeURIComponent(r.picture)}" alt=""></figure>`;
    return `<!doctype html><meta charset="utf-8"><title>Uji scan E-Form</title><style>body{font:14px system-ui;margin:24px;max-width:1100px}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:5px 9px;text-align:left}.ok{color:#15703a}.two{color:#a15c00}figure{margin:28px 0}figcaption{font-weight:600;margin-bottom:6px}img{width:100%;border:1px solid #ccc}</style>
<h1>Uji scan E-Form</h1><p>${escape(summary)}</p><p>Periksa tiap gambar: IP Server, Username dan Password di barisnya, nomor di sel "Dokumen No.", tanggal, nama dan TTD ICT di kotaknya.</p>
<table><tr><th>File</th><th>Hasil</th><th>Keterangan</th><th>Form</th><th>QR</th><th>ms</th></tr>${rows.map(line).join('')}</table>${rows.filter((r) => r.picture).map(figure).join('')}`;
}

const folder = resolve(process.argv[2] ?? DEFAULT_FOLDER);
if (!existsSync(folder)) { console.error(`Folder tidak ada: ${folder}`); process.exit(1); }
const files = readdirSync(folder).filter((name) => MIME[extname(name).toLowerCase()]);
if (files.length === 0) { console.error(`Belum ada PDF, JPG atau PNG di ${folder}`); process.exit(1); }

const out = join(dirname(folder), `3 Hasil uji ${new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '.')}`);
mkdirSync(out, { recursive: true });
const app = await appCode();
const rows = [];
for (const name of files) {
    const row = await trySample(app, folder, name, out).catch((err) => ({ name, qr: null, result: 'gagal dibuka', reason: err.message, kind: '', ms: 0, picture: null }));
    rows.push(row);
    console.log(`${row.picture ? 'OK ' : '-- '} ${name}: ${row.result}${row.reason ? ` (${row.reason})` : ''}, QR ${row.qr ?? 'tidak terbaca'}, ${row.ms} ms`);
}
const printed = rows.filter((r) => r.picture).length;
const tooMany = (rows.length - printed) / rows.length > TWO_PAGE_LIMIT;
const summary = `${printed} dari ${rows.length} file dicetak di atas scan, ${rows.length - printed} menjadi 2 halaman atau gagal.${tooMany ? ' Lebih dari sepertiga: aturannya terlalu ketat, jangan merge dulu.' : ''}`;
writeFileSync(join(out, 'laporan.html'), report(rows, summary));
console.log(`\n${summary}\nLaporan bergambar: ${join(out, 'laporan.html')}`);
process.exitCode = tooMany ? 2 : 0;
