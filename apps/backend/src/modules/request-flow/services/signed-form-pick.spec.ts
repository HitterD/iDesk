import { EFormType } from '../../eform-request/entities/eform-request.entity';
import { EFormSignedUpload } from '../../eform-request/entities/eform-signed-upload.entity';
import { paperOf } from './signed-form-pick';

const ctx = { flow: { id: 'f' }, eform: { id: 'e', formType: EFormType.VPN } } as never;
const managerWith = (uploads: unknown[], imports: unknown[], edited = false) => ({
    find: jest.fn(async (entity: unknown) => (entity === EFormSignedUpload ? uploads : imports)),
    exists: jest.fn(async () => edited),
}) as never;
const upload = (createdAt: string, status = 'PENDING_REVIEW') => ({ id: 'u1', status, createdAt: new Date(createdAt) });
const scan = (createdAt: string) => ({ version: 4, scanPath: 'request-scans/a.pdf', createdAt: new Date(createdAt) });

describe('the newest signed form counts, wherever it came from', () => {
    it('the upload when it came last', async () => {
        await expect(paperOf(managerWith([upload('2026-12-02')], [scan('2026-12-01')]), ctx, {})).resolves.toEqual({ uploadId: 'u1' });
    });
    it('the scan imported with a paper signature when it came last', async () => {
        await expect(paperOf(managerWith([upload('2026-12-01')], [scan('2026-12-02')]), ctx, {})).resolves.toEqual({ scanVersion: 4 });
    });
    it('not a newer scan whose answers were edited since', async () => {
        await expect(paperOf(managerWith([upload('2026-12-01')], [scan('2026-12-02')], true), ctx, {})).resolves.toEqual({ uploadId: 'u1' });
    });
    it('nothing when every form is void', async () => {
        await expect(paperOf(managerWith([upload('2026-12-01', 'STALE')], []), ctx, {})).resolves.toBeNull();
    });
});
