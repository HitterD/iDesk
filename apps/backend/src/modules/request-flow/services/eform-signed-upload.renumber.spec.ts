import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import { basename } from 'path';
import { EFormPdfService } from '../../eform-request/eform-pdf.service';
import { EFormRequest, EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { EFormSignedUpload, type SignedUploadFileMeta } from '../../eform-request/entities/eform-signed-upload.entity';
import { AuditAction } from '../../audit/entities/audit-log.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { EformSignedUploadService } from './eform-signed-upload.service';

const TID = '0b6d3c4e-1111-4222-8333-444455556677';
const UPID = '11111111-2222-4333-8444-555555556666';
const PDF_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const PDF_STORED = '22222222-2222-4222-8222-222222222222.pdf';
const PHOTO_STORED = '33333333-3333-4333-8333-333333333333.jpg';
const OLD_NO = 'F/ICT/04/0030';
const NEW_NO = 'F/ICT/04/0031';

const pdfMeta: SignedUploadFileMeta = { id: PDF_ID, storedName: PDF_STORED, fileName: 'Form VPN.pdf', mimeType: 'application/pdf', sizeBytes: 1000 };
const photoMeta: SignedUploadFileMeta = { id: 'photo-1', storedName: PHOTO_STORED, fileName: 'lembar2.jpg', mimeType: 'image/jpeg', sizeBytes: 500 };

const generated = (): Promise<Buffer> => new EFormPdfService().generatePdf({
    id: 'ef-1', formType: EFormType.VPN, status: EFormStatus.PENDING_ICT, requesterName: 'Billy Emanoel',
    formData: {}, documentNumber: OLD_NO, signatures: [], createdAt: new Date('2026-12-17T07:55:00Z'),
} as unknown as EFormRequest, undefined, { qrText: '171226-INF-0015/v1', version: 1 });

function setup(files: SignedUploadFileMeta[], disk: Record<string, Buffer>) {
    const latest = { id: UPID, eformRequestId: 'ef-1', version: 2, files } as EFormSignedUpload;
    const manager = { findOne: jest.fn(async () => latest), update: jest.fn(async () => undefined) };
    const audit = { logAsync: jest.fn() };
    const service = new EformSignedUploadService(
        { manager } as never, { load: jest.fn() } as never, {} as never, {} as never, {} as never, {} as never, undefined, audit as never,
    );
    jest.spyOn(fs, 'readFile').mockImplementation((async (path: string) => {
        const data = disk[basename(path)];
        if (!data) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
        return data;
    }) as never);
    jest.spyOn(fs, 'writeFile').mockImplementation((async (path: string, data: Buffer) => { disk[basename(path)] = data; }) as never);
    jest.spyOn(fs, 'unlink').mockImplementation((async (path: string) => { delete disk[basename(path)]; }) as never);
    return { service, manager, audit, latest, disk };
}

afterEach(() => jest.restoreAllMocks());

describe('EformSignedUploadService.renumberLatest', () => {
    it('writes a stamped copy of the PDF, keeps the uploaded file as original, and leaves a photo alone', async () => {
        const { service, manager, audit, disk } = setup([pdfMeta, photoMeta], { [PDF_STORED]: await generated(), [PHOTO_STORED]: Buffer.from('jpg') });
        await expect(service.renumberLatest('ef-1', OLD_NO, NEW_NO, 'it-1')).resolves.toEqual({ version: 2, updated: 1, skipped: 1 });

        const [, where, change] = manager.update.mock.calls[0] as unknown as [unknown, unknown, { files: SignedUploadFileMeta[] }];
        expect(where).toEqual({ id: UPID });
        const [pdf, photo] = change.files;
        expect(photo).toBe(photoMeta);
        expect(pdf.id).not.toBe(PDF_ID);
        expect(pdf.storedName).not.toBe(PDF_STORED);
        expect(pdf.fileName).toBe('Form VPN.pdf');
        expect(pdf.numberUpdate).toMatchObject({ from: OLD_NO, to: NEW_NO });
        expect(pdf.original).toEqual({ id: PDF_ID, storedName: PDF_STORED, sizeBytes: 1000 });
        expect(disk[PDF_STORED]).toBeDefined();
        expect(disk[pdf.storedName]?.length).toBe(pdf.sizeBytes);
        expect(audit.logAsync).toHaveBeenCalledWith(expect.objectContaining({ action: AuditAction.EFORM_DOCUMENT_NUMBER_UPDATE, entityId: 'ef-1' }));
    });

    it('leaves a version that no longer counts alone: the next form is printed with the new number', async () => {
        const { service, manager, latest } = setup([pdfMeta], {});
        latest.status = 'STALE';
        await expect(service.renumberLatest('ef-1', OLD_NO, NEW_NO, 'it-1')).resolves.toBeNull();
        expect(manager.update).not.toHaveBeenCalled();
    });

    it('a second change replaces the stamped copy and still keeps the first upload as original', async () => {
        const { service, manager, disk } = setup([pdfMeta], { [PDF_STORED]: await generated() });
        await service.renumberLatest('ef-1', OLD_NO, NEW_NO, 'it-1');
        const first = (manager.update.mock.calls[0] as unknown as [unknown, unknown, { files: SignedUploadFileMeta[] }])[2].files[0];
        manager.findOne.mockResolvedValueOnce({ id: UPID, version: 2, files: [first] } as never);

        await service.renumberLatest('ef-1', NEW_NO, 'F/ICT/04/0032', 'it-1');
        const second = (manager.update.mock.calls[1] as unknown as [unknown, unknown, { files: SignedUploadFileMeta[] }])[2].files[0];
        expect(second.numberUpdate).toMatchObject({ from: OLD_NO, to: 'F/ICT/04/0032' });
        expect(second.original?.id).toBe(PDF_ID);
        expect(disk[first.storedName]).toBeUndefined();
        expect(disk[PDF_STORED]).toBeDefined();
    });

    it('changing back to the number on the paper shows the uploaded file again', async () => {
        const { service, manager, disk } = setup([pdfMeta], { [PDF_STORED]: await generated() });
        await service.renumberLatest('ef-1', OLD_NO, NEW_NO, 'it-1');
        const stamped = (manager.update.mock.calls[0] as unknown as [unknown, unknown, { files: SignedUploadFileMeta[] }])[2].files[0];
        manager.findOne.mockResolvedValueOnce({ id: UPID, version: 2, files: [stamped] } as never);

        await service.renumberLatest('ef-1', NEW_NO, OLD_NO, 'it-1');
        const back = (manager.update.mock.calls[1] as unknown as [unknown, unknown, { files: SignedUploadFileMeta[] }])[2].files[0];
        expect(back).toEqual(pdfMeta);
        expect(disk[stamped.storedName]).toBeUndefined();
    });

    it('a scan without the number as text changes nothing', async () => {
        const { service, manager } = setup([pdfMeta], { [PDF_STORED]: await generated() });
        await expect(service.renumberLatest('ef-1', 'F/ICT/04/0099', NEW_NO, 'it-1')).resolves.toEqual({ version: 2, updated: 0, skipped: 1 });
        expect(manager.update).not.toHaveBeenCalled();
    });

    it('returns null when nothing was uploaded yet', async () => {
        const { service, manager } = setup([], {});
        manager.findOne.mockResolvedValueOnce(null as never);
        await expect(service.renumberLatest('ef-1', OLD_NO, NEW_NO, 'it-1')).resolves.toBeNull();
    });

    it('serves the kept original under its own id, named as the original', async () => {
        const stamped: SignedUploadFileMeta = {
            ...pdfMeta, id: 'stamped-1', storedName: '44444444-4444-4444-8444-444444444444.pdf',
            numberUpdate: { from: OLD_NO, to: NEW_NO, at: '2026-12-21T03:40:00.000Z' }, original: { id: PDF_ID, storedName: PDF_STORED, sizeBytes: 1000 },
        };
        const manager = { findOne: jest.fn(async () => ({ id: UPID, eformRequestId: 'ef-1', files: [stamped] })) };
        const ctx = { eform: { id: 'ef-1' }, requesterId: 'req-1', flow: { managerId: null, gmId: null }, ticket: { siteId: 'site-1' } };
        const service = new EformSignedUploadService(
            { manager } as never, { load: jest.fn(async () => ctx) } as never, {} as never, {} as never, {} as never, {} as never,
        );
        const viewer = { userId: 'req-1', role: UserRole.USER, siteId: 'site-1' };
        await expect(service.getFile(viewer, TID, UPID, PDF_ID)).resolves.toMatchObject({ fileName: 'Form VPN (asli).pdf' });
        expect((await service.getFile(viewer, TID, UPID, PDF_ID)).path).toContain(PDF_STORED);
        expect((await service.getFile(viewer, TID, UPID, 'stamped-1')).path).toContain(stamped.storedName);
    });

    it('keeps a digitally signed PDF untouched during renumber and downloadable with its original bytes', async () => {
        const signedBytes = Buffer.concat([await generated(), Buffer.from('\n% /Type /Sig /ByteRange [0 1 2 3]\n')]);
        const shaBefore = createHash('sha256').update(signedBytes).digest('hex');
        const digitalMeta: SignedUploadFileMeta = { ...pdfMeta, fileName: 'Form VPN Digital.pdf', sizeBytes: signedBytes.length };
        const { service, manager, disk } = setup([digitalMeta], { [PDF_STORED]: signedBytes });

        await expect(service.renumberLatest('ef-1', OLD_NO, NEW_NO, 'it-1')).resolves.toEqual({ version: 2, updated: 0, skipped: 1 });
        expect(manager.update).not.toHaveBeenCalled();
        expect(createHash('sha256').update(disk[PDF_STORED]).digest('hex')).toBe(shaBefore);

        const ctx = { eform: { id: 'ef-1' }, requesterId: 'req-1', flow: { managerId: null, kadivId: null, gmId: null }, ticket: { siteId: 'site-1' } };
        const reader = { load: jest.fn(async () => ctx) };
        const dlService = new EformSignedUploadService(
            { manager } as never, reader as never, {} as never, {} as never, {} as never, {} as never,
        );
        const file = await dlService.getFile({ userId: 'it-1', role: UserRole.AGENT, siteId: 'site-1' }, TID, UPID, PDF_ID);
        expect(file.fileName).toBe('Form VPN Digital.pdf');
        expect(file.path).toContain(PDF_STORED);
        expect(createHash('sha256').update(disk[PDF_STORED]).digest('hex')).toBe(shaBefore);
    });
});
