import { ConflictException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { labelsOfFlow } from '../domain/approver-labels';
import type { FlowContext, RequestFlowReader } from './request-flow-reader';
import type { RequestFlowStepper } from './request-flow-stepper';

const MAX_STEPS = 2;

/**
 * A complete signed form ends an approval still running in the app (Q4): every open step is recorded as signed on
 * paper, inside the grant's own transaction, so a grant that fails leaves the approval as it was. Returns the request
 * as it stands afterwards and who was recorded.
 */
export async function signOpenStepsOnPaper(
    deps: { reader: Pick<RequestFlowReader, 'load'>; stepper: Pick<RequestFlowStepper, 'sign'> }, manager: EntityManager, start: FlowContext, actorId: string,
): Promise<{ ctx: FlowContext; signed: string[] }> {
    const signed: string[] = [];
    let ctx = start;
    while (signed.length < MAX_STEPS && ctx.phase === 'approval' && ctx.step && ctx.approverId) {
        const label = labelsOfFlow(ctx).step[ctx.step];
        const signer = await manager.findOne(User, { where: { id: ctx.approverId }, select: ['id', 'fullName'] });
        const name = signer?.fullName ?? label;
        await deps.stepper.sign(manager, ctx, { signer: { id: ctx.approverId, name }, actorId, how: 'paper' });
        signed.push(`${label} (${name})`);
        ctx = await deps.reader.load(ctx.ticket.id, manager, true);
    }
    // The next signer is missing or inactive: IT has to pick one first, nothing is recorded.
    if (ctx.flow.returnedReason && signed.length) throw new ConflictException(`${ctx.flow.returnedReason} lewat "Tinjau", lalu berikan akses lagi.`);
    return { ctx, signed };
}
