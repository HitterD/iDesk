import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { UsersService } from './users.service';
import type { UserCrudService } from './user-crud.service';

describe('UsersService.updateOwnProfile', () => {
    const makeService = (current: Record<string, unknown> | undefined) => {
        const crud = {
            findById: jest.fn().mockResolvedValue(current),
            update: jest.fn().mockImplementation((id: string, dto: object) => Promise.resolve({ id, ...current, ...dto })),
        };
        const service = new UsersService(crud as unknown as UserCrudService, {} as never, {} as never, {} as never, {} as never);
        return { service, crud };
    };

    it('saves a phone change on an HRIS account', async () => {
        const { service, crud } = makeService({ id: 'u1', employeeId: '00000024', fullName: 'Ani', departmentId: 'd1' });
        await service.updateOwnProfile('u1', { phoneNumber: '+62 812', fullName: 'Ani' });
        expect(crud.update).toHaveBeenCalledWith('u1', { phoneNumber: '+62 812', fullName: 'Ani' });
    });

    it('refuses a department change on an HRIS account and saves nothing', async () => {
        const { service, crud } = makeService({ id: 'u1', employeeId: '00000024', fullName: 'Ani', departmentId: 'd1' });
        await expect(service.updateOwnProfile('u1', { departmentId: 'd2' })).rejects.toBeInstanceOf(ForbiddenException);
        expect(crud.update).not.toHaveBeenCalled();
    });

    it('lets an account without a NIK change its name', async () => {
        const { service, crud } = makeService({ id: 'u2', employeeId: null, fullName: 'System Administrator' });
        await service.updateOwnProfile('u2', { fullName: 'Admin' });
        expect(crud.update).toHaveBeenCalledWith('u2', { fullName: 'Admin' });
    });

    it('returns 404 for an unknown user', async () => {
        const { service } = makeService(undefined);
        await expect(service.updateOwnProfile('x', { phoneNumber: '1' })).rejects.toBeInstanceOf(NotFoundException);
    });
});
