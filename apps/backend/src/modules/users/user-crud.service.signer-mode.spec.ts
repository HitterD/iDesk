import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { UserCrudService } from './user-crud.service';

const problems = async (cls: any, body: object) => (await validate(plainToInstance(cls, body) as object, { whitelist: true, forbidNonWhitelisted: true })).map((e) => e.property);

describe('E-Form signers per account', () => {
    it('is set by an admin only: the own-profile body refuses it', async () => {
        expect(await problems(UpdateProfileDto, { eformSignerMode: 'OPTIONAL' })).toEqual(['eformSignerMode']);
        for (const eformSignerMode of ['AUTO', 'STANDARD', 'GM_ONLY', 'OPTIONAL']) expect(await problems(UpdateUserDto, { eformSignerMode })).toEqual([]);
        expect(await problems(UpdateUserDto, { eformSignerMode: 'NONE' })).toEqual(['eformSignerMode']);
    });

    it('writes the change to the audit log with who did it, before and after', async () => {
        const row: Record<string, unknown> = { id: 'u1', fullName: 'CONTOH', email: 'c@x.test', role: 'USER', isActive: true, jobTitle: 'Kepala', employeeId: '1', eformSignerMode: 'AUTO' };
        const repo = { findOne: jest.fn(async () => ({ ...row })), update: jest.fn(async (_id: string, change: object) => { Object.assign(row, change); }) };
        const audit = { logAsync: jest.fn() };
        const service = new UserCrudService(repo as any, {} as any, {} as any, {} as any, {} as any, audit as any, {} as any);
        await service.updateUserByAdmin('u1', { eformSignerMode: 'GM_ONLY' }, 'admin-1');
        expect(audit.logAsync).toHaveBeenCalledWith(expect.objectContaining({
            userId: 'admin-1', entityId: 'u1', description: 'User CONTOH updated · TTD E-Form: Otomatis → Cukup GM',
            oldValue: expect.objectContaining({ eformSignerMode: 'AUTO' }), newValue: expect.objectContaining({ eformSignerMode: 'GM_ONLY' }),
        }));
    });
});
