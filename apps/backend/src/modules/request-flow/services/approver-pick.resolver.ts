import { BadRequestException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { validateVpn2027ApproverText } from '../../eform-request/eform-approver-text-fit';
import { EFormType } from '../../eform-request/entities/eform-request.entity';
import { User } from '../../users/entities/user.entity';
import { approverMessages, approverLabels } from '../domain/approver-labels';
import { VPN_2027_RULE_VERSION, type RequiredSigners, type SignerRuleVersion } from '../domain/signer-policy';
import type { ApproverPickDto } from '../dto/approver-pick.dto';

/** One resolved signer: `userId` is null for a person typed by hand. */
export interface ResolvedApprover { userId: string | null; name: string; jobTitle: string }
/** Null: a signer this requester does not have to name, and did not. `kadiv` is present on VPN_2027. */
export interface ResolvedApprovers {
    manager: ResolvedApprover | null;
    kadiv?: ResolvedApprover | null;
    gm: ResolvedApprover | null;
}
const BOTH: RequiredSigners = { manager: true, gm: true };
export const KADIV_VPN_ONLY_MESSAGE = 'Kolom Kadiv hanya berlaku untuk E-Form VPN 2027';
export const KADEP_OR_KADIV_REQUIRED_MESSAGE = 'Pilih minimal salah satu: Kadep atau Kadiv';
export interface ApproverRequester { id: string; fullName: string; siteId: string | null }

const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
const isSamePerson = (a: ResolvedApprover, b: ResolvedApprover): boolean =>
    Boolean((a.userId && a.userId === b.userId) || sameName(a.name, b.name));

async function resolveOne(
    users: Repository<User>, requester: ApproverRequester, pick: ApproverPickDto | undefined, label: string, messages: ReturnType<typeof approverMessages>,
    required: string | null,
    checkPdfLength = false,
): Promise<ResolvedApprover | null> {
    if (!pick) {
        if (required) throw new BadRequestException(required);
        return null;
    }
    let resolved: ResolvedApprover;
    if (pick.userId) {
        if (pick.userId === requester.id) throw new BadRequestException(`${label} tidak boleh pemohon sendiri`);
        const user = await users.findOne({ where: { id: pick.userId, isActive: true }, select: ['id', 'fullName', 'jobTitle'] });
        if (!user) throw new BadRequestException(messages.inactive);
        // The requester may correct the job title printed on the form; the account itself is not changed.
        resolved = { userId: user.id, name: user.fullName, jobTitle: (pick.jobTitle?.trim() || user.jobTitle || '').trim() };
    } else {
        const name = pick.name?.trim() ?? '';
        const jobTitle = pick.jobTitle?.trim() ?? '';
        if (!name || !jobTitle) throw new BadRequestException(`${label}: nama dan jabatan wajib diisi`);
        if (jobTitle.length < 2) throw new BadRequestException(`${label}: jabatan minimal 2 huruf`);
        if (sameName(name, requester.fullName)) throw new BadRequestException(`${label} tidak boleh pemohon sendiri`);
        resolved = { userId: null, name, jobTitle };
    }
    if (checkPdfLength) {
        const lengthErr = validateVpn2027ApproverText(label, resolved.name, resolved.jobTitle);
        if (lengthErr) throw new BadRequestException(lengthErr);
    }
    return resolved;
}

/**
 * The signers of an e-form (2 slots for legacy/non-VPN; 3 slots Kadep/Kadiv/GM for VPN_2027).
 * Each signer is an active registered user (any site) or a person typed by hand.
 * Throws 400 for missing required slots, requester self-picking, duplicates, inactive users, or text exceeding PDF limits.
 */
export async function resolveApprovers(
    users: Repository<User>, requester: ApproverRequester, formType: EFormType,
    picks: { manager?: ApproverPickDto; kadiv?: ApproverPickDto; gm?: ApproverPickDto },
    required: RequiredSigners = BOTH,
    ruleVersion?: SignerRuleVersion | null,
): Promise<ResolvedApprovers> {
    const vpn2027 = ruleVersion === VPN_2027_RULE_VERSION && formType === EFormType.VPN;
    if (!vpn2027 && picks.kadiv) throw new BadRequestException(KADIV_VPN_ONLY_MESSAGE);

    const labels = approverLabels({ kind: 'EFORM', formType, signerRuleVersion: vpn2027 ? VPN_2027_RULE_VERSION : null });
    const messages = approverMessages(labels);
    if (!vpn2027) {
        const manager = await resolveOne(users, requester, picks.manager, labels.step.MANAGER, messages, required.manager ? messages.managerRequired : null);
        const gm = await resolveOne(users, requester, picks.gm, labels.step.GM, messages, required.gm ? messages.gmRequired : null);
        if (manager && gm && isSamePerson(manager, gm)) throw new BadRequestException(messages.sameSigner);
        return { manager, gm };
    }

    const kadivLabel = labels.kadiv ?? 'Kadiv';
    const manager = await resolveOne(users, requester, picks.manager, labels.step.MANAGER, messages, null, true);
    const kadiv = await resolveOne(users, requester, picks.kadiv, kadivLabel, messages, null, true);
    const gm = await resolveOne(users, requester, picks.gm, labels.step.GM, messages, required.gm ? messages.gmRequired : null, true);

    if (required.oneOfManagerOrKadiv && !manager && !kadiv) throw new BadRequestException(KADEP_OR_KADIV_REQUIRED_MESSAGE);
    if (manager && kadiv && isSamePerson(manager, kadiv)) throw new BadRequestException(`${labels.step.MANAGER} dan ${kadivLabel} harus orang yang berbeda`);
    if (manager && gm && isSamePerson(manager, gm)) throw new BadRequestException(messages.sameSigner);
    if (kadiv && gm && isSamePerson(kadiv, gm)) throw new BadRequestException(`${kadivLabel} dan ${labels.step.GM} harus orang yang berbeda`);
    return { manager, kadiv, gm };
}
