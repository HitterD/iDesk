import { emptyEform, type EformForm, type EformKind, type NasFolder, type NasServer } from './eformRules';

export interface EformPrefillSource {
    formType: EformKind;
    startDate: string;
    endDate: string | null;
    fields?: Record<string, string>;
    answers?: { department: string; division?: string; jobTitle?: string; screenshots: string[]; nasSelections: unknown[]; selectedNasServers: string[] };
}

export interface RenewSource { ticketId: string; eform: EformPrefillSource; managerId?: string | null }
const NAS_SERVERS: readonly string[] = ['JKT', 'KRW', 'SMG', 'SPJ'];
const isNasServer = (value: unknown): value is NasServer => typeof value === 'string' && NAS_SERVERS.includes(value);

function nasFolder(raw: unknown): NasFolder[] {
    if (!raw || typeof raw !== 'object') return [];
    const { nasId, folderPath, accessLevel } = raw as Record<string, unknown>;
    return isNasServer(nasId) && typeof folderPath === 'string'
        ? [{ srv: nasId, path: folderPath, rw: accessLevel === 'READ_WRITE' ? 'RW' : 'RO' }] : [];
}

/** Maps the stored answers back to the input controls, excluding credentials and signature. */
export function eformPrefill(eform: EformPrefillSource, department: string, managerId?: string | null): EformForm {
    const f = eform.fields ?? {};
    const a = eform.answers;
    return {
        ...emptyEform(eform.formType, eform.startDate), to: eform.endDate ?? '',
        dept: a?.department || department, division: a?.division ?? '', jobTitle: a?.jobTitle ?? '', managerId: managerId ?? '', reason: f.alasan ?? '',
        need: f.kebutuhanAkses === 'Remote PC Kantor' ? 'REMOTE' : f.kebutuhanAkses === 'Akses Jaringan Kantor' ? 'NETWORK' : f.kebutuhanAkses ?? '',
        websites: f.requestedWebsites ?? '', net: f.networkPurpose ?? '', host: f.hostname ?? '',
        usb: f.accessLevel === 'READ_WRITE' ? 'RW' : 'RO', fdInfo: f.flashdiskInfo ?? '',
        email: f.proposedEmail ?? f.emailAddress?.split('@')[0] ?? '', emailType: f.accountType === 'SHARING' ? 'SHARING' : 'PERSONAL',
        acct: f.synologyAccountStatus === 'EXISTING_ACCOUNT' ? 'EXISTING' : 'NEW', acctName: f.synologyAccountName ?? '',
        servers: (a?.selectedNasServers ?? []).filter(isNasServer), folders: (a?.nasSelections ?? []).flatMap(nasFolder),
        shotUrls: a?.screenshots ?? [],
    };
}

/** A renewal copies answers, but its end date, terms and signature belong to the new submission. */
export function renewalPrefill(source: RenewSource, today: string, department: string): EformForm {
    return { ...eformPrefill(source.eform, department, source.managerId), from: source.eform.endDate || today, to: '' };
}
