import { eformPrefill } from '@/features/client/components/create-request/eformPrefill';
import { toEformPayload, type EformForm, type EformKind } from '@/features/client/components/create-request/eformRules';
import type { RequestFlowView } from '../flowTypes';

type Payload = Record<string, unknown>;

/** What the wet-signed form was signed for: access, period and purpose. Department, division and job title are not in it (Q13). */
const SIGNED_FIELDS = ['startDate', 'endDate', 'requestedWebsites', 'networkPurpose', 'synologyAccountStatus', 'synologyAccountName', 'selectedNasServers'];

/** The answers on the ticket, as the edit form starts with them. */
export const initialAnswers = (eform: NonNullable<RequestFlowView['eform']>, managerId: string | null): EformForm =>
    eformPrefill({ ...eform, formType: eform.formType as EformKind }, '', managerId);

function signedAnswers(payload: Payload): string {
    // Supporting pictures are not printed on the form.
    const { screenshots: _pictures, ...answers } = (payload.formData ?? {}) as Payload;
    return JSON.stringify([
        SIGNED_FIELDS.map((key) => payload[key] ?? null),
        Object.entries(answers).sort(([a], [b]) => a.localeCompare(b)),
    ]);
}

/** Same rule as the server: an uploaded form ICT is about to use no longer counts once what was signed changes. */
export function willVoidSignedForm(view: RequestFlowView, initial: EformForm, next: Payload): boolean {
    const inUse = view.eform?.approvalMode === 'PAPER_UPLOAD' && view.phase === 'fulfill' && Boolean(view.eform.signedUploads?.length);
    return inUse && signedAnswers(toEformPayload(initial, '', true)) !== signedAnswers(next);
}
