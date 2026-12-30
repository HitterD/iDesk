import { BadRequestException } from '@nestjs/common';
import { Not, type EntityManager } from 'typeorm';
import type { EFormCredentialService } from '../../eform-request/eform-credential.service';
import { EFormCredential } from '../../eform-request/entities/eform-credential.entity';
import { EFormType, type EFormRequest } from '../../eform-request/entities/eform-request.entity';
import { EFormSignature } from '../../eform-request/entities/eform-signature.entity';
import { EFormSignedUpload } from '../../eform-request/entities/eform-signed-upload.entity';
import { DEFAULT_TIMEZONE, localDateKey } from '../../sla-config/business-hours.calc';
import { periodError, vpnPeriodError } from '../domain/eform-period';
import { askedEndOf, currentEndOf, isLongerThanSigned, PERIOD_REFUSED } from '../domain/signed-period';
import type { FlowActor } from './request-flow-review.service';
import { paperEndOf, type SignedFormPick } from './signed-form-pick';

/** What giving an access and correcting its document write alike: the credentials, ICT's signature and the paper in use. */

export const ICT_SIGNER_ROLE = 'ICT';
const PAST_END = 'Tanggal berakhir tidak boleh sebelum hari ini';

/** How `eform_credentials.accessExpiresAt` holds a day: midnight WIB. */
export const credentialEnd = (day: string | undefined): Date | null => (day ? new Date(`${day}T00:00:00+07:00`) : null);

/** Shorter ones could be part of an ordinary word. */
const PASSWORD_CHECK_MIN = 4;
/** The text is read on the ticket (a note on the access card, a reason in the chat): the password may not be in it. */
export const mentionsPassword = (text: string | undefined, password: string | undefined): boolean =>
    (password?.length ?? 0) >= PASSWORD_CHECK_MIN && Boolean(text?.includes(password!));

/** The password the requester logs in with after this step: the one given now, else the stored one ('' = none, or unreadable). */
export async function passwordInForce(
    manager: EntityManager, crypto: Pick<EFormCredentialService, 'decryptPassword'>, eformRequestId: string, given: string | undefined,
): Promise<string> {
    if (given) return given;
    const stored = await manager.findOne(EFormCredential, { where: { eformRequestId } });
    if (!stored) return '';
    try {
        return crypto.decryptPassword(stored);
    } catch {
        // Stored under another key or damaged: nobody can read it, so there is nothing to compare, and it may still be kept.
        return '';
    }
}

type Crypto = Pick<EFormCredentialService, 'encrypt'>;
export interface LoginData { server?: string; username?: string; password?: string; passwordKept?: boolean }

/** The encrypted login columns. A kept password (if there ever was one) moves along as it was stored. */
export function sealedLogin(crypto: Crypto, formType: EFormType, login: LoginData, previous: EFormCredential | null): Partial<EFormCredential> {
    const user = crypto.encrypt(login.username!.trim());
    const pass = login.passwordKept ? null : crypto.encrypt(login.password!);
    return {
        encryptedUsername: user.ciphertext, iv: user.iv, authTag: user.authTag,
        ...(pass
            ? { encryptedPassword: pass.ciphertext, passwordIv: pass.iv, passwordAuthTag: pass.authTag }
            : { encryptedPassword: previous?.encryptedPassword ?? null, passwordIv: previous?.passwordIv ?? null, passwordAuthTag: previous?.passwordAuthTag ?? null }),
        passwordKept: Boolean(login.passwordKept),
        // An e-mail account has no server to hand over.
        vpnServer: formType === EFormType.EMAIL ? '' : login.server?.trim() ?? '',
    };
}

/** ICT's signature on the form; an earlier one is replaced. */
export async function replaceIctSignature(manager: EntityManager, eformRequestId: string, actor: FlowActor, signatureData: string | null): Promise<void> {
    await manager.delete(EFormSignature, { eformRequestId, signerRole: ICT_SIGNER_ROLE });
    if (!signatureData) return;
    await manager.save(EFormSignature, manager.create(EFormSignature, {
        eformRequestId, signerId: actor.userId, signerName: actor.fullName, signatureData, how: 'digital', signerRole: ICT_SIGNER_ROLE,
    }));
}

/** The upload the document is made from is the valid one, and keeps the end date that was on it. `paper` null: made without any. */
export async function acceptPaper(manager: EntityManager, eform: EFormRequest, paper: SignedFormPick | null, paperEnd: string, actor: FlowActor): Promise<void> {
    for (const status of ['PENDING_REVIEW', 'VALIDATED'] as const) {
        await manager.update(EFormSignedUpload, { eformRequestId: eform.id, status, ...(paper && 'uploadId' in paper ? { id: Not(paper.uploadId) } : {}) }, { status: 'SUPERSEDED' });
    }
    if (!paper || !('uploadId' in paper)) return;
    await manager.update(EFormSignedUpload, { id: paper.uploadId, eformRequestId: eform.id }, {
        status: 'VALIDATED', reviewedById: actor.userId, reviewedAt: new Date(), signedEndDate: paperEnd,
    });
}

/** The end date on the chosen paper: the stored one, else what ICT reads on it. The access may not outlast it (Q21). */
export async function signedEndFor(
    manager: EntityManager, eform: EFormRequest, paper: SignedFormPick | null, dates: { accessExpiresAt?: string; paperEndDate?: string },
): Promise<string> {
    if (!paper) {
        const asked = askedEndOf(eform);
        if (isLongerThanSigned(dates.accessExpiresAt ?? currentEndOf(eform), asked)) throw new BadRequestException(PERIOD_REFUSED.longerThanAsked(asked));
        return asked;
    }
    const end = (await paperEndOf(manager, eform, paper)) ?? dates.paperEndDate;
    if (end === undefined) throw new BadRequestException(PERIOD_REFUSED.unknown);
    if (isLongerThanSigned(dates.accessExpiresAt ?? currentEndOf(eform), end)) throw new BadRequestException(PERIOD_REFUSED.longer(end));
    return end;
}

export function assertAccessEnd(eform: EFormRequest, accessExpiresAt?: string): void {
    // Left out keeps the date asked for: an old VPN request may have none, or one beyond 12 months (never permanent).
    if (accessExpiresAt === undefined) {
        const kept = eform.formType === EFormType.VPN ? vpnPeriodError(eform) : null;
        if (kept) throw new BadRequestException(kept);
        return;
    }
    const today = localDateKey(new Date(), DEFAULT_TIMEZONE);
    if (accessExpiresAt && accessExpiresAt < today) throw new BadRequestException(PAST_END);
    const rawStart = typeof eform.formData?.dariTanggal === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(eform.formData.dariTanggal)
        ? eform.formData.dariTanggal
        : localDateKey(eform.submittedAt ?? eform.createdAt ?? new Date(), DEFAULT_TIMEZONE);
    const err = periodError(eform.formType, rawStart, accessExpiresAt);
    if (err) throw new BadRequestException(err);
}
