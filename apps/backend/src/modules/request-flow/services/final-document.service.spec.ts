import { mkdirSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { degrees, PDFDocument } from 'pdf-lib';
import { EFormPdfService } from '../../eform-request/eform-pdf.service';
import { EFormRequest, EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { EFormSignedUpload } from '../../eform-request/entities/eform-signed-upload.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { PASSWORD_KEPT_TEXT, PASSWORD_MASK } from '../domain/final-access-text';
import { RequestDocumentRevision } from '../entities/request-document-revision.entity';
import { A4, paperForm, paperRequest, positionOf, readText, unpacked, type Warp } from '../pdf/signed-form.fixture';
import { SIGNED_FORM_UPLOAD_PATH } from './eform-signed-upload.service';
import { FinalDocumentService, type FinalDocumentInput } from './final-document.service';

const sharp = require('sharp');

const UPLOAD_ID = 'a3bb189e-8bf9-4c40-9f0c-3b9e7b0c1d2e';
const STORED = '0f0f0f0f-1111-4222-8333-444444444444';
const SECRET = 'Fiktif(1)#Zx';
const ACCESS = { server: '203.0.113.24', username: 'uji.vpn', password: SECRET, passwordKept: false };
const SCANS = join(process.cwd(), 'uploads', 'request-scans');
const written: string[] = [];
const put = (dir: string, name: string, bytes: Buffer) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, name), bytes); written.push(join(dir, name)); return name; };

describe('FinalDocumentService', () => {
    let form: Awaited<ReturnType<typeof paperForm>>;
    let signature: string;
    let request: EFormRequest;
    let upload: Partial<EFormSignedUpload>;
    let revision: Partial<RequestDocumentRevision> | null;
    let edited: boolean;
    let newer: Partial<EFormSignedUpload>[];
    let numberChange: { version: number } | null;

    beforeAll(async () => {
        form = await paperForm();
        const png: Buffer = await sharp({ create: { width: 200, height: 60, channels: 4, background: { r: 10, g: 20, b: 120, alpha: 1 } } }).png().toBuffer();
        signature = `data:image/png;base64,${png.toString('base64')}`;
        put(SIGNED_FORM_UPLOAD_PATH, `${STORED}.pdf`, form.pdf);
    });
    afterAll(() => written.forEach((path) => rmSync(path, { force: true })));
    beforeEach(() => {
        request = paperRequest();
        upload = {
            id: UPLOAD_ID, version: 2, status: 'PENDING_REVIEW', createdAt: new Date('2026-12-23T07:00:00Z'),
            files: [{ id: 'f', storedName: `${STORED}.pdf`, fileName: 'form ttd.pdf', mimeType: 'application/pdf', sizeBytes: 1 }],
        };
        revision = null;
        edited = false;
        newer = [];
        numberChange = null;
    });

    const manager = {
        findOne: jest.fn(async (entity: unknown, opts?: any): Promise<unknown> => (entity === EFormRequest ? request : entity === EFormSignedUpload ? upload : opts?.where?.label ? numberChange : revision)),
        find: jest.fn(async () => [...newer, upload]),
        exists: jest.fn(async () => edited),
    };
    const ctx = () => ({
        flow: { id: 'flow-1', documentVersion: 4, managerName: 'SITI CONTOH', gmName: 'ANDI CONTOH' },
        ticket: { id: 't-1', ticketNumber: '999999-TST-0001', siteId: 'site-1' }, requesterId: 'req-1', eform: request, hardware: null,
    });
    const service = () => new FinalDocumentService({ manager } as never, { load: async () => ctx() } as never, new EFormPdfService());
    const input = (over: Partial<FinalDocumentInput> = {}): FinalDocumentInput => ({
        source: { uploadId: UPLOAD_ID }, layout: 'AUTO', position: positionOf(form.cells), paperQr: '999999-TST-0001/v1', access: ACCESS,
        grantedBy: 'RINA CONTOH', accessEnd: '2027-12-31', signature, ...over,
    });
    const build = (over: Partial<FinalDocumentInput> = {}) => service().build(ctx() as never, 5, input(over), manager as never);
    const words = async (pdf: Buffer, page = 0) => (await readText(pdf))[page].map((t) => t.str).join('|');

    describe('VPN is never permanent', () => {
        it.each([
            ['', 'Isi tanggal selesai'],
            ['2029-01-01', 'Maksimal 12 bulan'],
        ])('refuses the end date "%s" on an old request whose paper says the same', async (accessEnd, message) => {
            const before = paperRequest();
            request = paperRequest({ formData: { ...before.formData, sampaiTanggal: accessEnd } } as never);
            await expect(build({ accessEnd })).rejects.toThrow(message);
        });
    });

    describe('nobody had to sign', () => {
        const free = () => ({ ...ctx(), flow: { id: 'flow-1', documentVersion: 4, signerPolicy: 'OPTIONAL', managerName: null, gmName: null } });
        const issue = (over: Partial<FinalDocumentInput> = {}) => service().build(free() as never, 5, input({ source: null, ...over }), manager as never);

        it('is the filled system form alone, without any signer column, and the password only in the full copy', async () => {
            const made = await issue();
            expect(made).toMatchObject({ form: 'SYSTEM', twoPageReason: null, source: null });
            expect(await readText(made.full!)).toHaveLength(1);
            const text = await words(made.full!);
            for (const value of [ACCESS.server, ACCESS.username, SECRET, 'RINA CONTOH']) expect(text).toContain(value);
            for (const gone of ['Atasan', '|GM|', 'TTD basah', '......']) expect(text).not.toContain(gone);
            const shared = await words(made.shared);
            expect(shared).toContain(PASSWORD_MASK);
            expect(shared).not.toContain(SECRET);
        });

        it('refuses incomplete access data, a later end, and any request that has signers', async () => {
            await expect(issue({ access: { ...ACCESS, server: '' } })).rejects.toThrow('wajib diisi');
            await expect(issue({ accessEnd: '2028-01-01' })).rejects.toThrow('melebihi yang diminta pemohon');
            await expect(build({ source: null })).rejects.toThrow('Pilih form ber-TTD dulu');
        });
    });

    describe('printed on the scan', () => {
        it('puts every value in its own row and box, on the one page that was signed', async () => {
            const made = await build();
            expect(made).toMatchObject({ form: 'OVERLAY', twoPageReason: null, source: { kind: 'UPLOAD', version: 2, uploadId: UPLOAD_ID, fileNames: ['form ttd.pdf'] } });
            const pages = await readText(made.full!);
            expect(pages).toHaveLength(1);
            for (const [value, cell] of [[ACCESS.server, 'server'], [ACCESS.username, 'username'], [SECRET, 'password'], ['RINA CONTOH', 'grantedBy']]) {
                const found = pages[0].filter((t) => t.str === value);
                const [x, y, w, h] = form.cells[cell];
                expect(found).toHaveLength(1);
                expect(found[0].x).toBeGreaterThan(x);
                expect(found[0].x).toBeLessThan(x + w);
                expect(found[0].y).toBeGreaterThan(y + 4);
                expect(found[0].y).toBeLessThan(y + h);
            }
        });

        it('makes the masked copy separately: the password is nowhere in the file', async () => {
            const { full, shared } = await build();
            expect(await words(full!)).toContain(SECRET);
            const text = await words(shared);
            expect(text).toContain(PASSWORD_MASK);
            expect(text).toContain(ACCESS.username);
            const hex = Buffer.from(SECRET, 'latin1').toString('hex');
            expect((await unpacked(full!)).toLowerCase()).toContain(hex);
            const inside = await unpacked(shared);
            expect(inside.toLowerCase()).not.toContain(hex);
            expect(inside).not.toContain('Fiktif');
        });

        it('"Password lama tetap berlaku" follows passwordKept, even when an old password is still stored', async () => {
            const made = await build({ access: { ...ACCESS, passwordKept: true } });
            expect(made.full).toBeNull();
            const text = await words(made.shared);
            expect(text).toContain(PASSWORD_KEPT_TEXT);
            expect(text).not.toContain(SECRET);
        });

        it('a form other than VPN gets only ICT\'s boxes', async () => {
            request = paperRequest({ formType: EFormType.WEBSITE, requestedWebsites: 'contoh.example.com' } as never);
            const made = await build({ access: null });
            expect(made.full).toBeNull();
            const added = (await words(made.shared)).replace(await words(form.pdf), '');
            expect(added).toContain('RINA CONTOH');
            expect(added).not.toContain(ACCESS.server);
        });

        it('prints the number on a paper that was printed before it had one, and needs the header for that (Q17)', async () => {
            const made = await build({ paperQr: 'DRAFT-VPN/v1' });
            expect(made.form).toBe('OVERLAY');
            const [x, y] = form.cells.number;
            const number = (await readText(made.shared))[0].filter((t) => t.str === ': F/ICT/04/9999').pop()!;
            expect(Math.abs(number.x - (x + 72))).toBeLessThan(0.5);
            expect(Math.abs(number.y - (y + 2.5 + 7.5 * 0.718))).toBeLessThan(0.5);

            const { number: _cut, ...rest } = form.cells;
            expect(await build({ paperQr: undefined, position: positionOf(rest) })).toMatchObject({ form: 'TWO_PAGE', twoPageReason: 'NUMBER_POSITION' });
            expect(await build({ position: positionOf(rest) })).toMatchObject({ form: 'OVERLAY' });
        });

        it('prints the current number when it was changed after the paper was printed', async () => {
            numberChange = { version: 3 };
            const numbers = async (paperQr: string) => (await readText((await build({ paperQr })).shared))[0].filter((t) => t.str === ': F/ICT/04/9999').length;
            expect(await numbers('999999-TST-0001/v2')).toBe(2);
            expect(await numbers('999999-TST-0001/v3')).toBe(1);
            expect(await numbers('999999-TST-0002/v9')).toBe(2);
        });

        it.each([90, 180, 270])('a scan stored with /Rotate %i: same place, and shown upright', async (turn) => {
            // The page content is turned back so that the displayed page is the form as printed.
            const doc = await PDFDocument.create();
            const [embedded] = await doc.embedPdf(form.pdf, [0]);
            const side = turn !== 180;
            const page = doc.addPage(side ? [A4.height, A4.width] : [A4.width, A4.height]);
            page.drawPage(embedded, turn === 90 ? { x: A4.height, y: 0, rotate: degrees(90) } : turn === 180 ? { x: A4.width, y: A4.height, rotate: degrees(180) } : { x: 0, y: A4.width, rotate: degrees(270) });
            page.setRotation(degrees(turn));
            upload.files![0].storedName = put(SIGNED_FORM_UPLOAD_PATH, `${STORED.slice(0, -3)}${turn}.pdf`, Buffer.from(await doc.save()));
            const made = await build();
            expect(made.form).toBe('OVERLAY');
            const saved = (await PDFDocument.load(made.full!)).getPage(0);
            expect(saved.getRotation().angle).toBe(turn);
            const user = (await readText(made.full!))[0].find((t) => t.str === ACCESS.username)!;
            const [cx, cy] = [form.cells.username[0] + 65, form.cells.username[1] + 3 + 8 * 0.718];
            // readText gives y from the top of the unrotated page.
            const wanted = turn === 90 ? [cy, A4.width - cx] : turn === 180 ? [A4.width - cx, A4.height - cy] : [A4.height - cy, cx];
            expect(Math.abs(user.x - wanted[0])).toBeLessThan(0.6);
            expect(Math.abs(user.y - wanted[1])).toBeLessThan(0.6);
        });

        it('a form scanned upside down is turned upright', async () => {
            const over: Warp = (x, y) => [1 - x / A4.width, 1 - y / A4.height];
            const made = await build({ position: positionOf(form.cells, over) });
            expect(made.form).toBe('OVERLAY');
            expect((await PDFDocument.load(made.full!)).getPage(0).getRotation().angle).toBe(180);
        });

        it('photos: a phone\'s EXIF turn is honoured, PNG works, and every file of the upload stays in the document', async () => {
            const photo = sharp({ create: { width: 1240, height: 1754, channels: 3, background: '#fafafa' } });
            const jpeg: Buffer = await photo.clone().rotate(270).jpeg().withMetadata({ orientation: 6 }).toBuffer();
            const png: Buffer = await photo.clone().png().toBuffer();
            upload.files = [
                { ...upload.files![0], storedName: put(SIGNED_FORM_UPLOAD_PATH, `${STORED.slice(0, -3)}aaa.jpg`, jpeg) },
                { ...upload.files![0], storedName: put(SIGNED_FORM_UPLOAD_PATH, `${STORED.slice(0, -3)}bbb.png`, png) },
            ];
            const made = await build();
            expect(made.form).toBe('OVERLAY');
            const doc = await PDFDocument.load(made.full!);
            expect(doc.getPageCount()).toBe(2);
            expect(doc.getPage(0).getRotation().angle).toBe(90);
            expect(Math.round(doc.getPage(0).getHeight())).toBe(595);
            expect(Math.round(doc.getPage(1).getWidth())).toBe(595);
        });
    });

    describe('two pages', () => {
        it('page 1 is the filled form that points to the scan, page 2 the scan as received', async () => {
            const made = await build({ layout: 'TWO_PAGE' });
            expect(made).toMatchObject({ form: 'TWO_PAGE', twoPageReason: 'CHOSEN' });
            const pages = await readText(made.full!);
            expect(pages).toHaveLength(2);
            const first = pages[0].map((t) => t.str).join('|');
            for (const text of [ACCESS.server, ACCESS.username, 'RINA CONTOH', ': 1/2', '31-12-2027']) expect(first).toContain(text);
            expect(first.match(/TTD basah: lihat halaman 2/g)).toHaveLength(3);
            expect(first).not.toContain('Admin ICT');
            expect(pages[1].map((t) => t.str).join('|')).toBe(await words(form.pdf));
            const masked = await readText(made.shared);
            expect(masked[0].map((t) => t.str).join('|')).toContain('(disamarkan)');
            expect((await unpacked(made.shared)).toLowerCase()).not.toContain(Buffer.from(SECRET, 'latin1').toString('hex'));
        });

        it('a long form says on which page the signatures really are', async () => {
            request = paperRequest({ formData: { ...paperRequest().formData, alasan: 'Alasan yang panjang sekali. '.repeat(260) } } as never);
            const pages = await readText((await build({ layout: 'TWO_PAGE' })).shared);
            const text = pages.map((p) => p.map((t) => t.str).join('|'));
            const own = text.length - 1;
            expect(own).toBeGreaterThan(1);
            expect(text.join('|')).toContain(`TTD basah: lihat halaman ${own + 1}`);
            expect(text[0]).toContain(`: 1/${own + 1}`);
        });

        it('is chosen by the server when printing on the scan is not safe', async () => {
            expect((await build({ position: undefined })).twoPageReason).toBe('NO_POSITION');
            expect((await build({ position: { ...positionOf(form.cells), page: 3 } })).twoPageReason).toBe('POSITION_INVALID');
            expect((await build({ accessEnd: '2027-06-30' })).twoPageReason).toBe('PERIOD_DIFFERS');
            upload.files![0].storedName = put(SIGNED_FORM_UPLOAD_PATH, `${STORED.slice(0, -3)}ccc.pdf`, Buffer.concat([form.pdf, Buffer.from('\n% /Type /Sig ')]));
            expect((await build()).twoPageReason).toBe('DIGITALLY_SIGNED');
        });

        it('an approver signed in iDesk after the paper came in: two pages, so that signature is in the document', async () => {
            const sign = (signedAt: string, over = {}) => { request = paperRequest({ signatures: [{ signerRole: 'GM', signerName: 'ANDI CONTOH', signatureData: signature, signedAt: new Date(signedAt), ...over }] } as never); };
            // The upload came in at 2026-12-23T07:00Z.
            sign('2026-12-23T08:00:00Z');
            expect(await build()).toMatchObject({ form: 'TWO_PAGE', twoPageReason: 'SIGNED_LATER' });
            sign('2026-12-23T06:00:00Z');
            expect((await build()).form).toBe('OVERLAY');
            sign('2026-12-23T08:00:00Z', { signatureData: null, how: 'paper' });
            expect((await build()).form).toBe('OVERLAY');
            sign('2026-12-23T08:00:00Z', { signerRole: 'VOID_GM' });
            expect((await build()).form).toBe('OVERLAY');
        });

        it('a password too long for its cell makes both copies two pages', async () => {
            const long = 'W'.repeat(60);
            const made = await build({ access: { ...ACCESS, password: long } });
            expect(made).toMatchObject({ form: 'TWO_PAGE', twoPageReason: 'TEXT_TOO_LONG' });
            expect(await readText(made.shared)).toHaveLength(2);
        });

        it('VPN_2027 digitally signed upload produces TWO_PAGE / DIGITALLY_SIGNED with 3 columns, neutral note, and keeps the original file untouched', async () => {
            const { readFileSync } = require('fs');
            const { createHash } = require('crypto');
            const { stampDocumentNumber } = require('../../eform-request/signed-form-number-stamp');
            const digitalBytes = Buffer.concat([form.pdf, Buffer.from('\n% /Type /Sig /ByteRange [0 100 200 300] ')]);
            const fileName = `${STORED.slice(0, -3)}dig.pdf`;
            const fullPath = join(SIGNED_FORM_UPLOAD_PATH, fileName);
            put(SIGNED_FORM_UPLOAD_PATH, fileName, digitalBytes);
            upload.files![0].storedName = fileName;
            const shaBefore = createHash('sha256').update(digitalBytes).digest('hex');

            // Renumber refuses digitally signed PDF so original stays untouched.
            await expect(stampDocumentNumber(digitalBytes, 'F/ICT/04/9999', 'F/ICT/04/8888')).resolves.toEqual({ ok: false, reason: 'DIGITALLY_SIGNED' });

            const ctx2027 = () => ({
                ...ctx(),
                flow: { id: 'flow-1', documentVersion: 4, signerRuleVersion: 'VPN_2027', signerPolicy: 'STANDARD', managerName: 'Wulan', managerJobTitle: 'Kadep', kadivName: 'Raka', kadivJobTitle: 'Kadiv', gmName: 'Bimo', gmJobTitle: 'GM' },
            });
            const made = await service().build(ctx2027() as never, 5, input(), manager as never);
            expect(made).toMatchObject({ form: 'TWO_PAGE', twoPageReason: 'DIGITALLY_SIGNED', source: { kind: 'UPLOAD', uploadId: UPLOAD_ID } });
            const page1 = (await readText(made.full!))[0].map((t) => t.str).join('|');
            expect(page1).toContain('Kadep');
            expect(page1).toContain('Kadiv');
            expect(page1).toContain('GM');
            expect(page1).not.toContain('TTD basah');
            expect(page1.match(/TTD: lihat halaman 2/g)).toHaveLength(4);

            // Original bytes on disk are completely unchanged and still contain signature markers.
            const diskBytes = readFileSync(fullPath);
            expect(createHash('sha256').update(diskBytes).digest('hex')).toBe(shaBefore);
            expect(diskBytes.toString('latin1')).toContain('/ByteRange');
        });
    });

    describe('the signed end date (Q21)', () => {
        const formData = () => paperRequest().formData as Record<string, unknown>;

        it('shorter is allowed on two pages; longer or no end date is refused, also in the preview', async () => {
            expect((await build({ accessEnd: '2027-06-30' })).twoPageReason).toBe('PERIOD_DIFFERS');
            await expect(build({ accessEnd: '2028-01-01' })).rejects.toThrow('melebihi form ber-TTD (31-12-2027)');
            await expect(build({ accessEnd: '', layout: 'TWO_PAGE' })).rejects.toThrow('form baru dengan TTD baru');
            const ict = { userId: 'it-1', role: UserRole.AGENT, siteId: 'site-1', fullName: 'RINA CONTOH' };
            await expect(service().preview(ict, 't-1', { uploadId: UPLOAD_ID, layout: 'AUTO', accessExpiresAt: '2028-01-01' })).rejects.toThrow('melebihi');
        });

        it('granted again: compares with the signed date, not with the date ICT gave the first time', async () => {
            request = paperRequest({ formData: { ...formData(), sampaiTanggal: '2027-06-30', signedEndDate: '2027-12-31', fulfilledWithoutCredentials: false } } as never);
            upload.signedEndDate = '2027-12-31';
            expect((await build({ accessEnd: '2027-06-30' })).twoPageReason).toBe('PERIOD_DIFFERS');
            expect((await build({ accessEnd: '2027-12-31' })).form).toBe('OVERLAY');
            await expect(build({ accessEnd: '2028-06-30', statedPaperEnd: '2029-01-01' })).rejects.toThrow('melebihi');
        });

        it('a paper that came in after a grant has its own date: never the one of the paper before it', async () => {
            // The request still carries 31-12-2027 of the first paper; nobody has read the new one yet.
            request = paperRequest({ formData: { ...formData(), sampaiTanggal: '2027-06-30', signedEndDate: '2027-12-31', fulfilledWithoutCredentials: false } } as never);
            await expect(build({ accessEnd: '2027-06-30' })).rejects.toThrow('belum diketahui');
            await expect(build({ accessEnd: '2027-12-31', statedPaperEnd: '2027-09-30' })).rejects.toThrow('melebihi form ber-TTD (30-09-2027)');
            expect((await build({ accessEnd: '2027-09-30', statedPaperEnd: '2027-09-30' })).form).toBe('OVERLAY');
            // Once stored on the version, that answer wins over a later one.
            upload.signedEndDate = '2027-09-30';
            await expect(build({ accessEnd: '2027-12-31', statedPaperEnd: '2027-12-31' })).rejects.toThrow('30-09-2027');
        });

        it('a paper without an end date allows every date, and that is not the same as unknown', async () => {
            request = paperRequest({ formType: EFormType.WEBSITE, formData: { ...formData(), sampaiTanggal: '2027-06-30', fulfilledWithoutCredentials: true } } as never);
            expect((await build({ access: null, accessEnd: '', statedPaperEnd: '' })).form).toBe('OVERLAY');
            upload.signedEndDate = '';
            expect((await build({ access: null, accessEnd: '2028-06-30' })).twoPageReason).toBe('PERIOD_DIFFERS');
        });

        it('granted before the signed date was kept: ICT has to say what the paper shows', async () => {
            request = paperRequest({ formData: { ...formData(), sampaiTanggal: '2027-06-30', fulfilledWithoutCredentials: false } } as never);
            await expect(build({ accessEnd: '2027-06-30' })).rejects.toThrow('belum diketahui');
            const ict = { userId: 'it-1', role: UserRole.AGENT, siteId: 'site-1', fullName: 'RINA CONTOH' };
            expect(await service().preview(ict, 't-1', { uploadId: UPLOAD_ID, layout: 'AUTO', position: positionOf(form.cells) } as never)).toMatchObject({ form: 'TWO_PAGE', twoPageReason: 'PAPER_END_UNKNOWN' });
            expect((await build({ accessEnd: '2027-06-30', statedPaperEnd: '2027-12-31' })).twoPageReason).toBe('PERIOD_DIFFERS');
            expect((await build({ accessEnd: '2027-06-30', statedPaperEnd: '2027-06-30' })).form).toBe('OVERLAY');
            await expect(build({ accessEnd: '2028-01-01', statedPaperEnd: '2027-12-31' })).rejects.toThrow('melebihi');
        });
    });

    describe('refusals', () => {
        it('incomplete VPN access data, a form that no longer counts, another request\'s upload', async () => {
            await expect(build({ access: { ...ACCESS, password: '' } })).rejects.toThrow('wajib diisi');
            await expect(build({ access: { ...ACCESS, server: ' ' } })).rejects.toThrow('wajib diisi');
            await expect(build({ access: null })).rejects.toThrow('wajib diisi');
            upload.status = 'STALE';
            await expect(build()).rejects.toThrow('tidak berlaku lagi');
            // An older version does not come back to life when a newer one was voided or refused.
            upload.status = 'SUPERSEDED';
            newer = [{ id: 'newer', version: 3, status: 'STALE' }];
            await expect(build()).rejects.toThrow('tidak berlaku lagi');
            newer = [];
            upload.status = 'REVISION_REQUESTED';
            await expect(build()).rejects.toThrow('sudah meminta revisi');
            // A wrong file IT took back does not take the older versions with it.
            upload.status = 'DISCARDED';
            await expect(build()).rejects.toThrow('sudah dibuang');
            upload.status = 'SUPERSEDED';
            newer = [{ id: 'newer', version: 3, status: 'DISCARDED' }];
            expect((await build()).form).toBe('OVERLAY');
            (upload as unknown) = null;
            await expect(build()).rejects.toThrow('tidak ditemukan');
        });

        it('never repeats the password in an error', async () => {
            const secret = 'Rahasia\u{1F511}\u4E2D';
            const err = await build({ access: { ...ACCESS, password: secret } }).catch((e: Error) => e) as Error;
            expect(err.message).toContain('Password memuat karakter');
            expect(`${err.message}${err.stack}`).not.toMatch(/Rahasia|\u{1F511}|\u4E2D/u);
        });

        it('a locked or broken file asks for another one', async () => {
            upload.files![0].storedName = put(SIGNED_FORM_UPLOAD_PATH, `${STORED.slice(0, -3)}ddd.pdf`, Buffer.from('%PDF-1.4 rusak'));
            await expect(build()).rejects.toThrow('Minta file lain');
        });

        it('Synology NAS and hardware requests have no signed form', async () => {
            request = paperRequest({ formType: EFormType.SYNOLOGY_NAS });
            await expect(build()).rejects.toThrow('hanya untuk E-Form');
            request = null as never;
            await expect(build()).rejects.toThrow('hanya untuk E-Form');
        });
    });

    it('uses the scan of an imported paper signature, unless the answers changed after it', async () => {
        const name = put(SCANS, `final-${Date.now()}.pdf`, form.pdf);
        revision = { version: 3, kind: 'IMP', scanPath: `request-scans/${name}`, createdAt: new Date('2026-12-22T00:00:00Z') };
        expect((await build({ source: { scanVersion: 3 } })).source).toEqual({ kind: 'SCAN', version: 3, fileNames: [], receivedAt: '2026-12-22T00:00:00.000Z' });
        edited = true;
        await expect(build({ source: { scanVersion: 3 } })).rejects.toThrow('tidak berlaku lagi');
        revision = { version: 3, kind: 'IMP', scanPath: `tickets/x/${name}` };
        await expect(build({ source: { scanVersion: 3 } })).rejects.toThrow('tidak ditemukan');
    });

    describe('preview', () => {
        const ict = { userId: 'it-1', role: UserRole.AGENT, siteId: 'site-1', fullName: 'RINA CONTOH' };
        const dto = () => ({ uploadId: UPLOAD_ID, layout: 'AUTO' as const, position: positionOf(form.cells), server: ACCESS.server });

        it('shows what is filled in so far and leaves the rest of the paper alone', async () => {
            const made = await service().preview(ict, 't-1', dto() as never);
            expect(made.form).toBe('OVERLAY');
            const text = await words(made.buffer);
            expect(text).toContain(ACCESS.server);
            expect(text).toContain('RINA CONTOH');
            expect(text.match(/Diisi oleh ICT/g)).toHaveLength(3);
        });

        it('a correction of a final document keeps the day the access was given', async () => {
            request = paperRequest({ status: EFormStatus.CONFIRMED } as never);
            upload.signedEndDate = '2027-12-31';
            const find = manager.find.getMockImplementation()!;
            manager.find.mockImplementation((async (entity: unknown) => (entity === RequestDocumentRevision
                ? [{ version: 5, label: 'Dokumen diperbaiki — X', createdAt: new Date('2026-12-20T03:00:00Z') }, { version: 4, label: 'Form valid & akses diberikan — X', createdAt: new Date('2026-12-03T18:30:00Z') }]
                : [upload])) as never);
            try {
                for (const layout of ['AUTO', 'TWO_PAGE']) {
                    const made = await service().preview(ict, 't-1', { ...dto(), layout } as never);
                    // 18.30 UTC is already the next day in Jakarta.
                    expect(await words(made.buffer)).toContain('04-12-2026');
                }
            } finally { manager.find.mockImplementation(find); }
        });

        it('never shows a VPN as permanent', async () => {
            request = paperRequest({ formData: { ...paperRequest().formData, sampaiTanggal: '' } } as never);
            await expect(service().preview(ict, 't-1', dto() as never)).rejects.toThrow('Isi tanggal selesai');
        });

        it('needs a form to be named', async () => {
            await expect(service().preview(ict, 't-1', { layout: 'AUTO' } as never)).rejects.toThrow('Pilih form ber-TTD dulu');
        });

        it.each([UserRole.USER, UserRole.MANAGER, UserRole.AGENT_ORACLE])('is refused to %s', async (role) => {
            await expect(service().preview({ ...ict, role }, 't-1', dto() as never)).rejects.toThrow('Hanya tim IT');
        });

        it('is refused to ICT of another site and on a request that was turned down', async () => {
            await expect(service().preview({ ...ict, siteId: 'site-2' }, 't-1', dto() as never)).rejects.toThrow();
            request = paperRequest({ status: EFormStatus.CANCELLED });
            await expect(service().preview(ict, 't-1', dto() as never)).rejects.toThrow('ditolak atau dibatalkan');
        });
    });
});
