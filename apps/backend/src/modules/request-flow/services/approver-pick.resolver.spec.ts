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
        expect(res.gm.jobTitle).toBe('GM Plant');
    });

    it('falls back to the account job title when the edited one is blank', async () => {
        const res = await run(EFormType.VPN, { userId: 'boss', jobTitle: '   ' }, { userId: 'gm' });
        expect(res.manager.jobTitle).not.toBe('');
        expect(res.manager.jobTitle).toBe((await run(EFormType.VPN, { userId: 'boss' }, { userId: 'gm' })).manager.jobTitle);
    });

    it('accepts a signer typed by hand next to a registered one', async () => {
        const res = await run(EFormType.EMAIL, { userId: 'boss' }, { name: ' Pak Hendra ', jobTitle: 'Direktur' });
        expect(res.gm).toEqual({ userId: null, name: 'Pak Hendra', jobTitle: 'Direktur' });
    });

    it.each([
        ['a missing slot', undefined, { userId: 'gm' }],
        ['the requester by id', { userId: 'me' }, { userId: 'gm' }],
        ['the requester by typed name', { name: 'ria indah', jobTitle: 'Staf' }, { userId: 'gm' }],
        ['the same person twice', { userId: 'boss' }, { userId: 'boss' }],
        ['the same typed name twice', { name: 'Budi Santoso', jobTitle: 'X' }, { userId: 'boss' }],
        ['a user of another site', { userId: 'other' }, { userId: 'gm' }],
        ['an unknown user', { userId: 'ghost' }, { userId: 'gm' }],
        ['a typed name without job title', { name: 'Pak Hendra' }, { userId: 'gm' }],
        ['a typed job title of one letter', { name: 'Pak Hendra', jobTitle: 'X' }, { userId: 'gm' }],
    ])('rejects %s', async (_label, manager, gm) => {
        await expect(run(EFormType.VPN, manager, gm)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('fails closed when the requester has no site', async () => {
        await expect(resolveApprovers(users as never, { ...ME, siteId: null }, EFormType.VPN, { manager: { userId: 'boss' }, gm: { userId: 'gm' } } as never))
            .rejects.toBeInstanceOf(BadRequestException);
    });

    it('words the errors with the labels of the form type', async () => {
        await expect(run(EFormType.WEBSITE, { userId: 'boss' }, undefined)).rejects.toThrow(/atasan tidak langsung/i);
        await expect(run(EFormType.VPN, { userId: 'boss' }, undefined)).rejects.toThrow(/gm/i);
    });
});
