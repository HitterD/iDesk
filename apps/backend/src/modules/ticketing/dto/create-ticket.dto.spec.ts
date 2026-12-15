import { validate } from 'class-validator';
import { CreateTicketDto } from './create-ticket.dto';
import { TicketPriority } from '../entities/ticket.entity';

const buildDto = (title: string) => {
  const dto = new CreateTicketDto();
  dto.title = title;
  dto.description = 'Mohon dibantu untuk update kubikasi item barang jadi.';
  dto.priority = TicketPriority.HIGH;
  return dto;
};

describe('CreateTicketDto', () => {
  it.each([
    'Update Kubikasi Item Barang Jadi',
    'Delete akun lama; create user baru',
    'Select printer lantai 2 | error',
  ])('should accept ordinary title "%s"', async (title) => {
    const errors = await validate(buildDto(title));
    expect(errors).toEqual([]);
  });

  it('accepts a description with a medium pasted sheet up to 50 000 characters and rejects one more', async () => {
    const atLimit = buildDto('Data stok gudang');
    atLimit.description = 'x'.repeat(50_000);
    expect(await validate(atLimit)).toEqual([]);
    const over = buildDto('Data stok gudang');
    over.description = 'x'.repeat(50_001);
    expect((await validate(over)).map((e) => e.property)).toEqual(['description']);
  });

  it('should still reject a title shorter than 5 characters', async () => {
    const errors = await validate(buildDto('abc'));
    expect(errors[0].property).toBe('title');
  });

  it('requires non-empty criticalReason when priority is CRITICAL', async () => {
    const critical = buildDto('Server produksi mati total');
    critical.priority = TicketPriority.CRITICAL;
    expect((await validate(critical)).map((e) => e.property)).toEqual(['criticalReason']);

    critical.criticalReason = '   ';
    expect((await validate(critical)).map((e) => e.property)).toEqual(['criticalReason']);

    critical.criticalReason = 'Seluruh operasional gudang terhenti.';
    expect(await validate(critical)).toEqual([]);
  });
});
