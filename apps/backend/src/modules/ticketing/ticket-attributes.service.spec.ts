import { BadRequestException } from '@nestjs/common';
import { AttributeType } from './entities/ticket-attribute.entity';
import { TicketAttributesService } from './ticket-attributes.service';

const row = (type: AttributeType, value: string) => ({ id: value, type, value, isEnabled: true });

const build = (rows: unknown[]) => {
    const repo = {
        count: jest.fn().mockResolvedValue(rows.length),
        find: jest.fn().mockResolvedValue(rows),
        create: jest.fn((data) => data),
        save: jest.fn(async (data) => data),
        delete: jest.fn(),
    };
    return { repo, service: new TicketAttributesService(repo as never) };
};

describe('TicketAttributesService', () => {
    it('hides retired categories without touching their rows', async () => {
        const { repo, service } = build([
            row(AttributeType.CATEGORY, 'General Inquiry'),
            row(AttributeType.CATEGORY, 'Technical Issue'),
            row(AttributeType.CATEGORY, 'Billing'),
            row(AttributeType.SOFTWARE, 'Billing'),
        ]);

        await service.onModuleInit();
        const all = await service.findAll();

        expect(all.categories.map((c) => c.value)).toEqual(['Technical Issue']);
        // Only the category is retired; an application may carry the same name.
        expect(all.software.map((s) => s.value)).toEqual(['Billing']);
        expect(repo.save).not.toHaveBeenCalled();
        expect(repo.delete).not.toHaveBeenCalled();
    });

    it('does not seed retired categories on a new install', async () => {
        const { repo, service } = build([]);

        await service.onModuleInit();

        const seeded = repo.save.mock.calls[0][0]
            .filter((a: { type: AttributeType }) => a.type === AttributeType.CATEGORY)
            .map((a: { value: string }) => a.value);
        expect(seeded).toEqual(['Technical Issue', 'Feature Request']);
    });

    it('refuses to add a retired category again, since it would never show up', async () => {
        const { repo, service } = build([]);

        await expect(service.create(AttributeType.CATEGORY, 'billing')).rejects.toThrow(BadRequestException);
        expect(repo.save).not.toHaveBeenCalled();
        await expect(service.create(AttributeType.SOFTWARE, 'Billing')).resolves.toMatchObject({ value: 'Billing' });
    });
});
