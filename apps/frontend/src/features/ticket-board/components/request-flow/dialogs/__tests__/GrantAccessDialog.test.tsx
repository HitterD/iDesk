import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '@/lib/api';
import { pickDate } from '@/test/pickDate';
import type { RequestFlowView } from '../../flowTypes';
import { formSources, type FormSource, type StoredSource } from '../../formSources';
import { GrantAccessDialog } from '../GrantAccessDialog';

vi.mock('@/lib/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/lib/pdf/PdfCanvasViewer', () => ({ PdfCanvasViewer: () => <div data-testid="pdf" /> }));
vi.mock('@/features/settings/hooks/useSavedSignature', () => ({ useSavedSignature: () => ({ hasSignature: true, previewUrl: 'data:x', loading: false }) }));
const POSITION = { page: 0, server: { quad: [0], paper: '#ffffff' } };
vi.mock('../../formPosition/readSignedForm', () => ({ readSignedForm: vi.fn(async () => ({ position: POSITION, qr: 'T-1/v2' })) }));

const UPLOAD: StoredSource = { kind: 'upload', key: 'u1', uploadId: 'u1', name: 'form ttd.pdf', meta: 'Upload Budi', image: false, files: [{ id: 'f1', mimeType: 'application/pdf' }] };
const CHAT = { kind: 'chat', key: '/uploads/b.pdf', name: 'dari chat.pdf', meta: 'Chat Budi', image: false, candidate: { path: '/uploads/b.pdf', messageId: 'm' } } as FormSource;
const view = (over: Partial<RequestFlowView> = {}, eform = {}): RequestFlowView => ({
    kind: 'EFORM', phase: 'fulfill', documentVersion: 2, revisions: [{ version: 2, kind: 'FIN', label: 'Final', actorName: 'Rina', createdAt: '2026-12-23T00:00:00Z' }], approvals: [],
    eform: { formType: 'VPN', approvalMode: 'PAPER_UPLOAD', documentNumber: 'F/ICT/04/0031', endDate: '2027-12-31', ...eform }, ...over,
}) as unknown as RequestFlowView;

/** The preview endpoint: what the server says it made, or how it refused. */
let answer: (body: Record<string, unknown>) => { form?: string; reason?: string; refuse?: string; status?: number };
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).buffer;
const previews = () => vi.mocked(api.post).mock.calls.map(([, body]) => body as Record<string, unknown>);

function open(over: Partial<Parameters<typeof GrantAccessDialog>[0]> = {}) {
    const onSubmit = vi.fn(async (_body: Record<string, unknown>): Promise<unknown> => undefined);
    const onStore = vi.fn(async () => ({ ...UPLOAD, key: 'u2', uploadId: 'u2', name: 'dari chat.pdf' }) as StoredSource);
    render(<GrantAccessDialog view={view()} ticketId="t-1" ticketNumber="T-1" signerName="Rina" sources={[UPLOAD, CHAT]} onStore={onStore} onSubmit={onSubmit} onClose={() => undefined} {...over} />);
    return { onSubmit, onStore };
}
const save = () => screen.getByRole('button', { name: /^(Berikan|Perbaiki) akses$/ }) as HTMLButtonElement;
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const fill = () => { type('IP Server', '203.0.113.24'); type('Username', 'budi.vpn'); type('Password', 'Fiktif#27'); };

beforeEach(() => {
    // The calendar offers no past day: the dates below must stay ahead of "today".
    vi.setSystemTime(new Date('2026-12-30T09:00:00+07:00'));
    globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as never;
    answer = () => ({ form: 'OVERLAY' });
    vi.mocked(api.get).mockReset().mockResolvedValue({ data: new ArrayBuffer(4), headers: { 'content-type': 'application/pdf' } });
    vi.mocked(api.post).mockReset().mockImplementation(async (_url, body) => {
        const { form, reason, refuse, status = 400 } = answer(body as Record<string, unknown>);
        if (refuse !== undefined) throw { response: { status, data: bytes({ message: refuse }) } };
        return { data: new ArrayBuffer(8), headers: { 'x-document-form': form, ...(reason ? { 'x-two-page-reason': reason } : {}) } };
    });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('GrantAccessDialog', () => {
    it('previews the stored form, and saves exactly what was previewed', async () => {
        const { onSubmit } = open();
        expect(screen.getByText('Isi IP Server')).toBeTruthy();
        fill();
        await waitFor(() => expect(save()).toBeEnabled(), { timeout: 3000 });
        const seen = previews().at(-1)!;
        expect(seen).toEqual({
            uploadId: 'u1', layout: 'AUTO', position: POSITION, paperQr: 'T-1/v2', accessExpiresAt: '2027-12-31', useSavedSignature: true, signatureSource: 'saved',
            server: '203.0.113.24', username: 'budi.vpn', password: 'Fiktif#27',
        });
        expect(screen.getByRole('radio', { name: 'Di atas scan' })).toBeChecked();
        await act(async () => { fireEvent.click(save()); });
        expect(onSubmit).toHaveBeenCalledWith({ ...seen, mode: 'CREDENTIALS' });
    });

    it('nobody had to sign: the system form is ready without picking anything', async () => {
        const free = view({ revisions: [] }, { needsSignedForm: false, signedUploads: [] });
        const sources = formSources(free, []);
        expect(sources.map((s) => s.kind)).toEqual(['system']);
        expect(formSources(view({ revisions: [] }, { needsSignedForm: true, signedUploads: [] }), [])).toEqual([]);
        answer = () => ({ form: 'SYSTEM' });
        const { onSubmit } = open({ view: free, sources });
        fill();
        await waitFor(() => expect(save()).toBeEnabled(), { timeout: 3000 });
        expect(screen.queryByRole('radio', { name: 'Di atas scan' })).toBeNull();
        expect(screen.queryByText(/QR tidak terbaca/)).toBeNull();
        await act(async () => { fireEvent.click(save()); });
        const [body] = onSubmit.mock.calls[0];
        expect(body).toMatchObject({ mode: 'CREDENTIALS', systemForm: true, accessExpiresAt: '2027-12-31', useSavedSignature: true });
        expect(body).not.toHaveProperty('uploadId');
        expect(api.get).not.toHaveBeenCalled();
    });

    it('cannot be saved while the preview is not of what is filled in now', async () => {
        open();
        fill();
        await waitFor(() => expect(save()).toBeEnabled(), { timeout: 3000 });
        type('Username', 'lain.vpn');
        expect(save()).toBeDisabled();
        await waitFor(() => expect(save()).toBeEnabled(), { timeout: 3000 });
        expect(previews().at(-1)).toMatchObject({ username: 'lain.vpn' });
    });

    it('a chat file is only stored when it is picked, never by opening the dialog', async () => {
        const { onStore } = open({ sources: [CHAT] });
        expect(screen.getByText('Pilih form ber-TTD')).toBeTruthy();
        expect(onStore).not.toHaveBeenCalled();
        expect(api.post).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('radio', { name: /dari chat\.pdf/ }));
        expect(onStore).toHaveBeenCalledWith(CHAT);
        await waitFor(() => expect(previews().at(-1)).toMatchObject({ uploadId: 'u2' }));
    });

    it('says why a form could not be stored and lets ICT pick again', async () => {
        open({ sources: [CHAT], onStore: vi.fn(async () => { throw { response: { data: { message: 'File harus PDF, JPG, atau PNG' } } }; }) });
        fireEvent.click(screen.getByRole('radio', { name: /dari chat\.pdf/ }));
        expect(await screen.findByText('File harus PDF, JPG, atau PNG')).toBeTruthy();
        expect(screen.getByRole('radio', { name: /dari chat\.pdf/ })).toBeTruthy();
    });

    it('a wrong file on an older request can be taken back; elsewhere there is no such button', async () => {
        const onDiscard = vi.fn(async () => undefined);
        open({ onDiscard, sources: [UPLOAD] });
        fireEvent.click(await screen.findByRole('button', { name: 'Buang form ttd.pdf' }));
        await waitFor(() => expect(onDiscard).toHaveBeenCalledWith('u1'));
        cleanup();
        open();
        await waitFor(() => expect(screen.getAllByRole('button', { name: 'Ganti' })).toHaveLength(2));
        expect(screen.queryByRole('button', { name: /^Buang/ })).toBeNull();
    });

    it('a scan that is too crooked: two pages, said once, and "Di atas scan" is off', async () => {
        answer = () => ({ form: 'TWO_PAGE', reason: 'TILT' });
        open();
        expect(await screen.findByText('Form terlalu miring atau terpotong. Dipakai versi 2 halaman.')).toBeTruthy();
        expect(screen.getByRole('radio', { name: 'Di atas scan' })).toBeDisabled();
        expect(screen.getByRole('radio', { name: '2 halaman' })).toBeChecked();
    });

    it('ICT can choose two pages and go back', async () => {
        answer = (body) => (body.layout === 'TWO_PAGE' ? { form: 'TWO_PAGE', reason: 'CHOSEN' } : { form: 'OVERLAY' });
        open();
        await screen.findByLabelText('Preview dokumen');
        fireEvent.click(screen.getByRole('radio', { name: '2 halaman' }));
        await waitFor(() => expect(previews().at(-1)).toMatchObject({ layout: 'TWO_PAGE' }), { timeout: 3000 });
        await waitFor(() => expect(screen.getByRole('radio', { name: 'Di atas scan' })).toBeEnabled());
        fireEvent.click(screen.getByRole('radio', { name: 'Di atas scan' }));
        await waitFor(() => expect(previews().at(-1)).toMatchObject({ layout: 'AUTO' }), { timeout: 3000 });
    });

    it('a date longer than the paper is refused in the server\'s own words, and cannot be saved', async () => {
        answer = (body) => (String(body.accessExpiresAt) > '2027-12-31' ? { refuse: 'Tanggal berakhir melebihi form ber-TTD (31-12-2027).' } : { form: 'OVERLAY' });
        open();
        fill();
        pickDate('Akses berakhir', '2028-01-31');
        expect((await screen.findAllByText(/melebihi form ber-TTD/, {}, { timeout: 3000 })).length).toBeGreaterThan(0);
        expect(save()).toBeDisabled();
    });

    it('asks for the date on the paper when nobody knows it, also when the paper has none', async () => {
        answer = (body) => (body.paperEndDate === undefined ? { form: 'TWO_PAGE', reason: 'PAPER_END_UNKNOWN' } : { form: 'OVERLAY' });
        const { onSubmit } = open();
        fill();
        await screen.findByRole('button', { name: /^Tanggal berakhir yang tertulis di form,/ }, { timeout: 3000 });
        expect(screen.getByText('Isi tanggal berakhir yang tertulis di form')).toBeTruthy();
        pickDate('Tanggal berakhir yang tertulis di form', '2027-12-31');
        await waitFor(() => expect(previews().at(-1)).toMatchObject({ paperEndDate: '2027-12-31' }), { timeout: 3000 });
        fireEvent.click(screen.getByLabelText('Form tidak punya tanggal berakhir'));
        await waitFor(() => expect(save()).toBeEnabled(), { timeout: 3000 });
        await act(async () => { fireEvent.click(save()); });
        expect(onSubmit.mock.calls[0][0]).toMatchObject({ paperEndDate: '' });
    });

    it('a VPN without an end date has no document to show', async () => {
        open({ view: view({}, { endDate: null }) });
        expect(await screen.findByText('Isi tanggal berakhir untuk melihat hasilnya.')).toBeTruthy();
        expect(api.post).not.toHaveBeenCalled();
        fill();
        expect(screen.getByText('Isi tanggal berakhir akses')).toBeTruthy();
    });

    it('the end date of a kind that may be permanent can be taken out; the preview and the save follow', async () => {
        const { onSubmit } = open({ view: view({}, { formType: 'WEBSITE', endDate: '2027-06-30' }) });
        await waitFor(() => expect(previews().at(-1)).toMatchObject({ accessExpiresAt: '2027-06-30' }), { timeout: 3000 });
        fireEvent.click(screen.getByRole('button', { name: 'Tanpa tanggal akhir' }));
        await waitFor(() => expect(previews().at(-1)).toMatchObject({ accessExpiresAt: '' }), { timeout: 3000 });
        await waitFor(() => expect(save()).toBeEnabled(), { timeout: 3000 });
        await act(async () => { fireEvent.click(save()); });
        expect(onSubmit.mock.calls[0][0]).toMatchObject({ accessExpiresAt: '' });
    });

    it('a VPN end date cannot be taken out', () => {
        open();
        expect(screen.queryByRole('button', { name: 'Tanpa tanggal akhir' })).toBeNull();
    });

    it('other forms ask no access data and may have no end date', async () => {
        const { onSubmit } = open({ view: view({}, { formType: 'WEBSITE', endDate: null }) });
        expect(screen.queryByLabelText('IP Server')).toBeNull();
        expect(screen.queryByRole('radio', { name: 'Tanpa kredensial' })).toBeNull();
        await waitFor(() => expect(save()).toBeEnabled(), { timeout: 3000 });
        expect(previews().at(-1)).not.toHaveProperty('password');
        await act(async () => { fireEvent.click(save()); });
        expect(onSubmit.mock.calls[0][0]).toMatchObject({ mode: 'NO_CREDENTIALS', accessExpiresAt: '' });
    });

    it('an e-mail account: username and first password are required and saved, but never sent for the document', async () => {
        const { onSubmit } = open({ view: view({}, { formType: 'EMAIL', endDate: null }) });
        expect(screen.queryByLabelText('IP Server')).toBeNull();
        expect(screen.queryByRole('radio', { name: 'Tanpa kredensial' })).toBeNull();
        expect(screen.queryByLabelText('Password lama tetap berlaku')).toBeNull();
        expect(screen.getByText('Isi Username')).toBeTruthy();
        type('Username', 'budi.contoh');
        expect(screen.getByText('Isi Password')).toBeTruthy();
        type('Password', 'Fiktif#27');
        await waitFor(() => expect(save()).toBeEnabled(), { timeout: 3000 });
        expect(JSON.stringify(previews())).not.toMatch(/budi\.contoh|Fiktif/);
        await act(async () => { fireEvent.click(save()); });
        expect(onSubmit.mock.calls[0][0]).toMatchObject({ mode: 'CREDENTIALS', username: 'budi.contoh', password: 'Fiktif#27', accessExpiresAt: '' });
    });

    it('correcting an e-mail account: the username is there, the password is new or the earlier one stays', async () => {
        const { onSubmit } = open({
            view: view({ accessIssue: { note: 'Tidak bisa login', byName: 'Budi', at: '2026-12-23T00:00:00Z' } }, { formType: 'EMAIL', hasCredentials: true }),
            previousAccess: { server: '', username: 'budi.contoh' },
        });
        expect((screen.getByLabelText('Username') as HTMLInputElement).value).toBe('budi.contoh');
        expect(screen.getByText('Isi Password')).toBeTruthy();
        fireEvent.click(screen.getByLabelText('Password lama tetap berlaku'));
        await waitFor(() => expect(save()).toBeEnabled(), { timeout: 3000 });
        await act(async () => { fireEvent.click(save()); });
        expect(onSubmit.mock.calls[0][0]).toMatchObject({ mode: 'CREDENTIALS', username: 'budi.contoh', passwordKept: true });
        expect(onSubmit.mock.calls[0][0]).not.toHaveProperty('password');
    });

    it('correcting an access starts from the earlier server and username, never from the password', async () => {
        open({ view: view({ accessIssue: { note: 'Password salah', byName: 'Budi', at: '2026-12-23T00:00:00Z' } }), previousAccess: { server: '203.0.113.24', username: 'budi.vpn' } });
        expect(screen.getByText('Budi: Password salah')).toBeTruthy();
        expect(screen.getByText(/v2 menjadi v3/)).toBeTruthy();
        expect((screen.getByLabelText('IP Server') as HTMLInputElement).value).toBe('203.0.113.24');
        expect((screen.getByLabelText('Password') as HTMLInputElement).value).toBe('');
        expect(save().textContent).toContain('Perbaiki akses');
    });

    describe('"Perbaiki dokumen"', () => {
        const OTHER: StoredSource = { ...UPLOAD, key: 'u9', uploadId: 'u9', name: 'lebih baru.pdf' };
        const given = { server: '203.0.113.24', username: 'budi.vpn', password: 'Fiktif#27' };
        const repair = (over: Partial<Parameters<typeof GrantAccessDialog>[0]> = {}) =>
            open({ view: view({ phase: 'done', documentVersion: 6 }), sources: [OTHER, UPLOAD], previousAccess: given, repair: { version: 6, sourceKey: 'u1' }, ...over });
        const saveIt = () => screen.getByRole('button', { name: 'Simpan v7' }) as HTMLButtonElement;

        it('starts from the form and the data of the final version, and needs a reason', async () => {
            const { onSubmit } = repair();
            expect(screen.getAllByRole('heading', { name: 'Perbaiki dokumen' }).length).toBeGreaterThan(0);
            expect(screen.getByText(/v6 menjadi v7/)).toBeTruthy();
            expect(screen.getByText('form ttd.pdf')).toBeTruthy();
            expect(await screen.findByText('Isi alasan perbaikan', {}, { timeout: 3000 })).toBeTruthy();
            expect(saveIt()).toBeDisabled();
            type('Alasan perbaikan', '  IP Server salah ketik ');
            type('IP Server', '203.0.113.99');
            await waitFor(() => expect(saveIt()).toBeEnabled(), { timeout: 3000 });
            expect(screen.getByText('Pemohon diberi tahu. Status tiket tetap.')).toBeTruthy();
            await act(async () => { fireEvent.click(saveIt()); });
            const sent = onSubmit.mock.calls[0][0];
            expect(sent).toMatchObject({ uploadId: 'u1', server: '203.0.113.99', username: 'budi.vpn', password: 'Fiktif#27', reason: 'IP Server salah ketik', replacesVersion: 6 });
            expect(sent).not.toHaveProperty('mode');
            // The reason is no part of the document, so typing it asks for no new preview.
            expect(previews().some((body) => 'reason' in body)).toBe(false);
        });

        it('an e-mail account: its login can be corrected, and is never sent for the document', async () => {
            const email = (hasCredentials: boolean) => view({ phase: 'done', documentVersion: 6 }, { formType: 'EMAIL', hasCredentials });
            const { onSubmit } = repair({ view: email(true), previousAccess: { username: 'budi@contoh.test', password: 'Fiktif#27' } });
            expect(screen.queryByLabelText('IP Server')).toBeNull();
            fireEvent.click(screen.getByRole('button', { name: 'Ganti password' }));
            type('Password', 'Fiktif#28');
            type('Alasan perbaikan', 'Password salah ketik');
            await waitFor(() => expect(saveIt()).toBeEnabled(), { timeout: 3000 });
            await act(async () => { fireEvent.click(saveIt()); });
            expect(onSubmit.mock.calls[0][0]).toMatchObject({ username: 'budi@contoh.test', password: 'Fiktif#28' });
            expect(JSON.stringify(previews())).not.toMatch(/Fiktif|budi@/);
            cleanup();
            // Never stored: only the form is corrected, or the login is filled in completely.
            const old = repair({ view: email(false), previousAccess: null });
            type('Alasan perbaikan', 'Form salah');
            await waitFor(() => expect(saveIt()).toBeEnabled(), { timeout: 3000 });
            type('Username', 'budi@contoh.test');
            expect(saveIt()).toBeDisabled();
            type('Username', '');
            await act(async () => { fireEvent.click(saveIt()); });
            expect(old.onSubmit.mock.calls[0][0]).not.toHaveProperty('username');
        });

        it('data that arrives after ICT started typing fills only the fields still empty', () => {
            const props = { view: view({ phase: 'done' }), ticketId: 't-1', ticketNumber: 'T-1', signerName: 'Rina', sources: [UPLOAD], repair: { version: 6 }, onStore: vi.fn(), onSubmit: vi.fn(), onClose: vi.fn() };
            const { rerender } = render(<GrantAccessDialog {...props} previousAccess={null} />);
            type('IP Server', '203.0.113.99');
            rerender(<GrantAccessDialog {...props} previousAccess={given} />);
            expect(['IP Server', 'Username', 'Password'].map((l) => (screen.getByLabelText(l) as HTMLInputElement).value)).toEqual(['203.0.113.99', 'budi.vpn', 'Fiktif#27']);
        });

        it('the password that was given stays hidden and as it is until "Ganti"', () => {
            repair();
            const field = () => screen.getByLabelText('Password') as HTMLInputElement;
            expect([field().type, field().readOnly]).toEqual(['password', true]);
            fireEvent.click(screen.getByRole('button', { name: 'Ganti password' }));
            expect([field().value, field().readOnly]).toEqual(['', false]);
            type('Password', 'Fiktif#27');
            expect(field().readOnly).toBe(false);
        });
    });

    it('an older request waiting on the GM says whose signature is taken from the form', () => {
        open({ view: view({ phase: 'appr_gm', approvals: [{ role: 'MANAGER', label: 'Atasan', name: 'Wulan', signed: true, signedAt: null }, { role: 'GM', label: 'GM', name: 'Bimo', signed: false, signedAt: null }] }, { approvalMode: 'IN_APP' }) });
        expect(screen.getByText('TTD GM (Bimo) dicatat dari form ini.')).toBeTruthy();
    });

    it('a broken preview can be tried again; a failed save keeps everything that was filled in', async () => {
        let broken = true;
        answer = () => (broken ? { refuse: 'x', status: 500 } : { form: 'OVERLAY' });
        const { onSubmit } = open();
        onSubmit.mockRejectedValueOnce({ response: { data: { message: 'Pengajuan ini tidak sedang menunggu pemberian akses' } } });
        fill();
        await screen.findByRole('button', { name: 'Coba lagi' }, { timeout: 3000 });
        broken = false;
        fireEvent.click(await screen.findByRole('button', { name: 'Coba lagi' }, { timeout: 3000 }));
        await waitFor(() => expect(save()).toBeEnabled(), { timeout: 3000 });
        await act(async () => { fireEvent.click(save()); });
        expect((await screen.findByRole('alert')).textContent).toContain('tidak sedang menunggu');
        expect((screen.getByLabelText('Password') as HTMLInputElement).value).toBe('Fiktif#27');
        expect(save()).toBeEnabled();
    });

    it('VPN_2027 shows the 3-column signature reminder and "Minta unggah ulang" button', () => {
        const onRequestRevision = vi.fn();
        open({ view: view({ signerRuleVersion: 'VPN_2027' }), onRequestRevision });
        expect(screen.getByText('Periksa 3 kolom TTD: Kadep, Kadiv, GM.')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Minta unggah ulang' }));
        expect(onRequestRevision).toHaveBeenCalledTimes(1);
    });

    it('legacy VPN ticket (no signerRuleVersion) does NOT show the 3-column reminder', () => {
        open({ view: view({ signerRuleVersion: null }) });
        expect(screen.queryByText(/Periksa 3 kolom TTD/)).toBeNull();
        expect(screen.queryByRole('button', { name: 'Minta unggah ulang' })).toBeNull();
    });
});
