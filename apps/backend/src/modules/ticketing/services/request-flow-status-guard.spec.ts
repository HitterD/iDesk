import { ConflictException } from '@nestjs/common';
import { TicketStatus } from '../entities/ticket.entity';
import { REQUEST_FLOW_FINAL_STEP_CODE } from '../utils/request-flow-state.util';
import {
    assertNoCancelOverRunningRequest, assertNoManualFlowFinish, assertNoRequesterCloseOverRunningFlow,
    blocksCancelOverRunningRequest, blocksManualFlowFinish,
} from './request-flow-status-guard';

const flowWith = (hw: string | null, ef: string | null = null) => ({ query: jest.fn(async () => [{ hw, ef }]) }) as never;
const noFlow = { query: jest.fn(async () => []) } as never;

describe('request-flow status guard (B2/B3)', () => {
    it('refuses an agent RESOLVED on a running request ticket with the final-step code', async () => {
        const error = await assertNoManualFlowFinish(flowWith('UNDER_REVIEW'), 't', TicketStatus.IN_PROGRESS, TicketStatus.RESOLVED).catch((e) => e);
        expect(error).toBeInstanceOf(ConflictException);
        expect(error.getResponse()).toMatchObject({ code: REQUEST_FLOW_FINAL_STEP_CODE, phase: 'review' });
        expect(String((error.getResponse() as { message: string }).message)).not.toContain('tombol Resolved');
    });

    it.each([
        [{ hw: 'SUBMITTED', ef: null }, 'review', /tinjau permintaan/i],
        [{ hw: null, ef: 'AWAITING_SIGNED_UPLOAD' }, 'upload', /form ber-TTD/i],
        [{ hw: null, ef: 'PENDING_MANAGER' }, 'appr_mgr', /persetujuan atasan/i],
        [{ hw: null, ef: 'PENDING_GM' }, 'appr_gm', /persetujuan GM/i],
        [{ hw: 'APPROVED', ef: null }, 'procure', /pembelian barang/i],
        [{ hw: 'AWAITING_DELIVERY', ef: null }, 'delivery', /barang tiba/i],
        [{ hw: 'INSTALLATION', ef: null, scheduleStatus: null }, 'schedule', /usulkan jadwal/i],
        [{ hw: 'INSTALLATION', ef: null, scheduleStatus: 'PROPOSED_AWAITING_USER' }, 'schedule', /memohon memilih jadwal|pemohon memilih jadwal/i],
        [{ hw: 'INSTALLATION', ef: null, scheduleStatus: 'CONFIRMED' }, 'install', /tahap akhir pemasangan/i],
        [{ hw: null, ef: 'PENDING_ICT' }, 'fulfill', /tahap akhir pemberian akses/i],
    ])('409 message names the next step for %o -> %s', async (row, phase, pattern) => {
        const mgr = { query: jest.fn(async () => [row]) } as never;
        const error = await assertNoManualFlowFinish(mgr, 't', TicketStatus.IN_PROGRESS, TicketStatus.RESOLVED).catch((e) => e);
        expect(error).toBeInstanceOf(ConflictException);
        expect(error.getResponse()).toMatchObject({ code: REQUEST_FLOW_FINAL_STEP_CODE, phase });
        expect((error.getResponse() as { message: string }).message).toMatch(pattern);
    });

    it('lets other statuses, non-flow tickets and finished requests through', async () => {
        await expect(assertNoManualFlowFinish(flowWith('UNDER_REVIEW'), 't', TicketStatus.TODO, TicketStatus.IN_PROGRESS)).resolves.toBeUndefined();
        await expect(assertNoManualFlowFinish(noFlow, 't', TicketStatus.IN_PROGRESS, TicketStatus.RESOLVED)).resolves.toBeUndefined();
        await expect(assertNoManualFlowFinish(flowWith(null, 'CONFIRMED'), 't', TicketStatus.IN_PROGRESS, TicketStatus.RESOLVED)).resolves.toBeUndefined();
        await expect(assertNoManualFlowFinish(flowWith('UNDER_REVIEW'), 't', TicketStatus.RESOLVED, TicketStatus.RESOLVED)).resolves.toBeUndefined();
    });

    it('bulk skips the same tickets instead of throwing', async () => {
        await expect(blocksManualFlowFinish(flowWith(null, 'PENDING_ICT'), 't', TicketStatus.RESOLVED)).resolves.toBe(true);
        await expect(blocksManualFlowFinish(flowWith(null, 'PENDING_ICT'), 't', TicketStatus.IN_PROGRESS)).resolves.toBe(false);
    });

    it('the requester cannot close over a running request, but can over one awaiting confirmation', async () => {
        await expect(assertNoRequesterCloseOverRunningFlow(flowWith('PROCUREMENT'), 't')).rejects.toThrow(ConflictException);
        await expect(assertNoRequesterCloseOverRunningFlow(flowWith('AWAITING_USER_CONFIRMATION'), 't')).resolves.toBeUndefined();
    });
});

describe('cancel over a running request (Q20)', () => {
    const requestRow = (kind: string) => ({ query: jest.fn(async () => [{ kind }]) }) as never;

    it.each(['Hardware', 'E-Form'])('refuses the cancel and names the %s request', async (kind) => {
        const error = await assertNoCancelOverRunningRequest(requestRow(kind), 't').catch((e) => e);
        expect(error).toBeInstanceOf(ConflictException);
        expect(error.message).toBe(
            `Tiket tidak bisa dibatalkan karena permintaan ${kind} pada tiket ini masih berjalan. Batalkan permintaannya dulu atau tunggu sampai selesai.`,
        );
        await expect(blocksCancelOverRunningRequest(requestRow(kind), 't')).resolves.toBe(true);
    });

    it('lets a ticket without a running request through', async () => {
        await expect(assertNoCancelOverRunningRequest(noFlow, 't')).resolves.toBeUndefined();
        await expect(blocksCancelOverRunningRequest(noFlow, 't')).resolves.toBe(false);
    });
});
