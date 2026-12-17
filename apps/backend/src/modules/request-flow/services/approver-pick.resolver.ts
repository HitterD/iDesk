import { BadRequestException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { EFormType } from '../../eform-request/entities/eform-request.entity';
import { User } from '../../users/entities/user.entity';
import { approverMessages, approverLabels } from '../domain/approver-labels';
import type { ApproverPickDto } from '../dto/approver-pick.dto';

/** One resolved signer: `userId` is null for a person typed by hand. */
export interface ResolvedApprover { userId: string | null; name: string; jobTitle: string }
export interface ResolvedApprovers { manager: ResolvedApprover; gm: ResolvedApprover }
export interface ApproverRequester { id: string; fullName: string; siteId: string | null }

const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

async function resolveOne(
    users: Repository<User>, requester: ApproverRequester, pick: ApproverPickDto | undefined, label: string, messages: ReturnType<typeof approverMessages>,
    required: string,
): Promise<ResolvedApprover> {
    if (!pick) throw new BadRequestException(required);
    if (pick.userId) {
        if (pick.userId === requester.id) throw new BadRequestException(`${label} tidak boleh pemohon sendiri`);
        const user = await users.findOne({ where: { id: pick.userId, isActive: true }, select: ['id', 'fullName', 'jobTitle', 'siteId'] });
        // A user of another site is reported as "not found": the form never reveals who exists elsewhere.
        if (!user || !requester.siteId || user.siteId !== requester.siteId) throw new BadRequestException(messages.inactive);
        // The requester may correct the job title printed on the form; the account itself is not changed.
        return { userId: user.id, name: user.fullName, jobTitle: (pick.jobTitle?.trim() || user.jobTitle || '').trim() };
    }
    const name = pick.name?.trim() ?? '';
    const jobTitle = pick.jobTitle?.trim() ?? '';
    if (!name || !jobTitle) throw new BadRequestException(`${label}: nama dan jabatan wajib diisi`);
    if (jobTitle.length < 2) throw new BadRequestException(`${label}: jabatan minimal 2 huruf`);
    if (sameName(name, requester.fullName)) throw new BadRequestException(`${label} tidak boleh pemohon sendiri`);
    return { userId: null, name, jobTitle };
}

/**
 * Both signers an e-form needs (slot 1 and slot 2), each a registered user of the requester's site or a person typed by
 * hand. Throws a 400 for a missing slot, the requester themself, the same person twice, or an inactive/other-site user.
 */
export async function resolveApprovers(
    users: Repository<User>, requester: ApproverRequester, formType: EFormType,
    picks: { manager?: ApproverPickDto; gm?: ApproverPickDto },
): Promise<ResolvedApprovers> {
    const labels = approverLabels({ kind: 'EFORM', formType });
    const messages = approverMessages(labels);
    const manager = await resolveOne(users, requester, picks.manager, labels.step.MANAGER, messages, messages.managerRequired);
    const gm = await resolveOne(users, requester, picks.gm, labels.step.GM, messages, messages.gmRequired);
    const duplicate = manager.userId && manager.userId === gm.userId || sameName(manager.name, gm.name);
    if (duplicate) throw new BadRequestException(messages.sameSigner);
    return { manager, gm };
}
