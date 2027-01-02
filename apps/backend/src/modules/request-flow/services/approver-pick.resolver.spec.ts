import { BadRequestException } from '@nestjs/common';
import { EFormType } from '../../eform-request/entities/eform-request.entity';
import { resolveApprovers } from './approver-pick.resolver';

const ME = { id: 'me', fullName: 'Ria Indah', siteId: 'site-a' };
const PEOPLE: Record<string, { id: string; fullName: string; jobTitle: string; siteId: string }> = {
    boss: { id: 'boss', fullName: 'Budi Santoso', jobTitle: 'Kepala QC', siteId: 'site-a' },
    gm: { id: 'gm', fullName: 'Sari Dewi', jobTitle: 'GM Operasional', siteId: 'site-a' },
    other: { id: 'other', fullName: 'Orang Lain', jobTitle: 'Manajer', siteId: 'site-b' },
};
const users = { findOne: jest.fn(async ({ where }: { where: { id: string } }) => PEOPLE[where.id] ?? null) };
const run = (formType: EFormType, manager: object | undefined, gm: object | undefined) =>
    resolveApprovers(users as never, ME, formType, { manager, gm } as never);

describe('resolveApprovers', () => {
    it('reads name and job title of registered users', async () => {
        await expect(run(EFormType.VPN, { userId: 'boss' }, { userId: 'gm' })).resolves.toEqual({
            manager: { userId: 'boss', name: 'Budi Santoso', jobTitle: 'Kepala QC' },
            gm: { userId: 'gm', name: 'Sari Dewi', jobTitle: 'GM Operasional' },
        });
    });

    it('prints the job title the requester edited for a registered user', async () => {
        const res = await run(EFormType.VPN, { userId: 'boss', jobTitle: ' Section Head QC ' }, { userId: 'gm', jobTitle: 'GM Plant' });
        expect(res.manager).toEqual({ userId: 'boss', name: 'Budi Santoso', jobTitle: 'Section Head QC' });
        expect(res.gm!.jobTitle).toBe('GM Plant');
    });

    it('falls back to the account job title when the edited one is blank', async () => {
        const res = await run(EFormType.VPN, { userId: 'boss', jobTitle: '   ' }, { userId: 'gm' });
        expect(res.manager!.jobTitle).not.toBe('');
        expect(res.manager!.jobTitle).toBe((await run(EFormType.VPN, { userId: 'boss' }, { userId: 'gm' })).manager!.jobTitle);
    });

    it('accepts a signer typed by hand next to a registered one', async () => {
        const res = await run(EFormType.EMAIL, { userId: 'boss' }, { name: ' Pak Hendra ', jobTitle: 'Direktur' });
        expect(res.gm!).toEqual({ userId: null, name: 'Pak Hendra', jobTitle: 'Direktur' });
    });

    it('accepts an active signer of another site', async () => {
        await expect(run(EFormType.VPN, { userId: 'boss' }, { userId: 'other' })).resolves.toEqual({
            manager: { userId: 'boss', name: 'Budi Santoso', jobTitle: 'Kepala QC' },
            gm: { userId: 'other', name: 'Orang Lain', jobTitle: 'Manajer' },
        });
    });

    it('accepts active signers when the requester has no site', async () => {
        await expect(resolveApprovers(users as never, { ...ME, siteId: null }, EFormType.VPN, { manager: { userId: 'boss' }, gm: { userId: 'other' } } as never))
            .resolves.toEqual({
                manager: { userId: 'boss', name: 'Budi Santoso', jobTitle: 'Kepala QC' },
                gm: { userId: 'other', name: 'Orang Lain', jobTitle: 'Manajer' },
            });
    });

    it.each([
        ['a missing slot', undefined, { userId: 'gm' }],
        ['the requester by id', { userId: 'me' }, { userId: 'gm' }],
        ['the requester by typed name', { name: 'ria indah', jobTitle: 'Staf' }, { userId: 'gm' }],
        ['the same person twice', { userId: 'boss' }, { userId: 'boss' }],
        ['the same typed name twice', { name: 'Budi Santoso', jobTitle: 'X' }, { userId: 'boss' }],
        ['an unknown or inactive user', { userId: 'ghost' }, { userId: 'gm' }],
        ['a typed name without job title', { name: 'Pak Hendra' }, { userId: 'gm' }],
        ['a typed job title of one letter', { name: 'Pak Hendra', jobTitle: 'X' }, { userId: 'gm' }],
    ])('rejects %s', async (_label, manager, gm) => {
        await expect(run(EFormType.VPN, manager, gm)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('a signer that is not required may be left out, but one that is named is still checked', async () => {
        const optional = (manager: object | undefined, gm: object | undefined, required = { manager: false, gm: false }) =>
            resolveApprovers(users as never, ME, EFormType.VPN, { manager, gm } as never, required);
        await expect(optional(undefined, undefined)).resolves.toEqual({ manager: null, gm: null });
        await expect(optional(undefined, { userId: 'gm' }, { manager: false, gm: true })).resolves.toMatchObject({ manager: null, gm: { userId: 'gm' } });
        await expect(optional({ userId: 'boss' }, undefined, { manager: false, gm: true })).rejects.toThrow('Pilih GM penyetuju');
        await expect(optional({ userId: 'me' }, undefined)).rejects.toThrow('tidak boleh pemohon sendiri');
        await expect(optional({ userId: 'ghost' }, undefined)).rejects.toBeInstanceOf(BadRequestException);
        await expect(optional({ userId: 'other' }, undefined)).resolves.toMatchObject({ manager: { userId: 'other' }, gm: null });
        await expect(optional({ userId: 'boss' }, { userId: 'boss' })).rejects.toThrow('orang yang berbeda');
    });

    it('words the errors with the labels of the form type', async () => {
        await expect(run(EFormType.WEBSITE, { userId: 'boss' }, undefined)).rejects.toThrow(/atasan tidak langsung/i);
        await expect(run(EFormType.VPN, { userId: 'boss' }, undefined)).rejects.toThrow(/gm/i);
    });

    describe('VPN_2027 (Kadep / Kadiv / GM)', () => {
        const KADIV = { id: 'kadiv', fullName: 'Raka Putra', jobTitle: 'Kepala Divisi Operasional', siteId: 'site-b' };
        const users2027 = {
            findOne: jest.fn(async ({ where }: { where: { id: string } }) => ({ ...PEOPLE, kadiv: KADIV } as Record<string, any>)[where.id] ?? null),
        };
        const run2027 = (
            picks: { manager?: object; kadiv?: object; gm?: object },
            required = { manager: false, kadiv: false, gm: true, oneOfManagerOrKadiv: true },
        ) => resolveApprovers(users2027 as never, ME, EFormType.VPN, picks as never, required, 'VPN_2027');

        it('accepts Kadep+GM, Kadiv+GM, or Kadep+Kadiv+GM for STANDARD', async () => {
            await expect(run2027({ manager: { userId: 'boss' }, gm: { userId: 'gm' } })).resolves.toEqual({
                manager: { userId: 'boss', name: 'Budi Santoso', jobTitle: 'Kepala QC' },
                kadiv: null,
                gm: { userId: 'gm', name: 'Sari Dewi', jobTitle: 'GM Operasional' },
            });
            await expect(run2027({ kadiv: { userId: 'kadiv' }, gm: { userId: 'gm' } })).resolves.toEqual({
                manager: null,
                kadiv: { userId: 'kadiv', name: 'Raka Putra', jobTitle: 'Kepala Divisi Operasional' },
                gm: { userId: 'gm', name: 'Sari Dewi', jobTitle: 'GM Operasional' },
            });
            await expect(run2027({ manager: { userId: 'boss' }, kadiv: { userId: 'kadiv' }, gm: { userId: 'gm' } })).resolves.toMatchObject({
                manager: { userId: 'boss' }, kadiv: { userId: 'kadiv' }, gm: { userId: 'gm' },
            });
        });

        it('requires Kadep or Kadiv plus GM for STANDARD, allows GM only for GM_ONLY, and allows none for OPTIONAL', async () => {
            await expect(run2027({ gm: { userId: 'gm' } })).rejects.toThrow(/Kadep atau Kadiv/i);
            await expect(run2027({ kadiv: { userId: 'kadiv' } })).rejects.toThrow(/GM/i);
            await expect(run2027({ gm: { userId: 'gm' } }, { manager: false, kadiv: false, gm: true, oneOfManagerOrKadiv: false }))
                .resolves.toMatchObject({ manager: null, kadiv: null, gm: { userId: 'gm' } });
            await expect(run2027({}, { manager: false, kadiv: false, gm: false, oneOfManagerOrKadiv: false }))
                .resolves.toEqual({ manager: null, kadiv: null, gm: null });
        });

        it('rejects duplicates across all three slots, self as Kadiv, and Kadiv on non-VPN forms', async () => {
            await expect(run2027({ manager: { userId: 'boss' }, kadiv: { userId: 'boss' }, gm: { userId: 'gm' } }))
                .rejects.toThrow(/Kadep dan Kadiv harus orang yang berbeda/i);
            await expect(run2027({ kadiv: { userId: 'gm' }, gm: { userId: 'gm' } }))
                .rejects.toThrow(/Kadiv dan GM harus orang yang berbeda/i);
            await expect(run2027({ kadiv: { userId: 'me' }, gm: { userId: 'gm' } }))
                .rejects.toThrow(/Kadiv tidak boleh pemohon sendiri/i);
            await expect(run2027({ kadiv: { name: 'Ria Indah', jobTitle: 'Kadiv' }, gm: { userId: 'gm' } }))
                .rejects.toThrow(/Kadiv tidak boleh pemohon sendiri/i);
            await expect(resolveApprovers(users2027 as never, ME, EFormType.WEBSITE, { manager: { userId: 'boss' }, kadiv: { userId: 'kadiv' }, gm: { userId: 'gm' } } as never))
                .rejects.toThrow(/Kolom Kadiv hanya berlaku untuk E-Form VPN 2027/i);
        });

        it('rejects names or job titles that do not fit in 6 pt x 2 lines in the VPN_2027 PDF column', async () => {
            const tooLong = 'Kepala Divisi Pengembangan Infrastruktur Sistem Informasi Teknologi Korporat Regional';
            await expect(run2027({ kadiv: { name: 'Raka', jobTitle: tooLong }, gm: { userId: 'gm' } }))
                .rejects.toThrow(/Kadiv:.*jabatan.*terlalu panjang/i);
            await expect(run2027({ manager: { userId: 'boss', jobTitle: tooLong }, gm: { userId: 'gm' } }))
                .rejects.toThrow(/Kadep:.*jabatan.*terlalu panjang/i);
            await expect(run2027({ kadiv: { name: tooLong, jobTitle: 'Kadiv' }, gm: { userId: 'gm' } }))
                .rejects.toThrow(/Kadiv:.*nama.*terlalu panjang/i);
        });
    });
});
