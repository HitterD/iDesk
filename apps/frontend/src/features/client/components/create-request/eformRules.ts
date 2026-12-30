import { toSignaturePayload, type SignatureSelection } from '@/components/ui/SignaturePicker';

/** Rules of the unified E-Form request form: what each kind needs, how long it may last, and the payload it sends. */
export type EformKind = 'VPN' | 'WEBSITE' | 'NETWORK' | 'FLASHDISK' | 'EMAIL' | 'SYNOLOGY_NAS';
export type NasServer = 'JKT' | 'KRW' | 'SMG' | 'SPJ';
export type NasRights = 'RO' | 'RW';
export interface NasFolder { srv: NasServer; path: string; rw: NasRights }

/** Access that may be permanent (no end date); every other kind must end within 12 months. */
export const PERMANENT_KINDS: readonly EformKind[] = ['WEBSITE', 'EMAIL', 'SYNOLOGY_NAS'];
export const MAX12_KINDS: readonly EformKind[] = ['VPN', 'NETWORK', 'FLASHDISK'];
export const MAX_DAYS = 366;
const DAY_MS = 86_400_000;
export const VPN_HOSTNAME_MAX = 253;
const EMAIL_DOMAIN = '@kapalapi.co.id';

/** One signer slot: a registered employee (`userId`, name and job title copied from the account) or a typed person. */
export interface ApproverPick { userId?: string; name: string; jobTitle: string; manual: boolean }
export const emptyApprover = (): ApproverPick => ({ name: '', jobTitle: '', manual: false });

export interface EformForm {
    kind: EformKind;
    from: string;
    to: string;
    reason: string;
    dept: string;
    division: string;
    jobTitle: string;
    managerId: string;
    /** Slot 1 and slot 2 of the signers (VPN: Atasan + GM; others: Atasan langsung + Atasan tidak langsung). */
    manager?: ApproverPick;
    gm?: ApproverPick;
    terms: boolean;
    signature: string | null;
    signatureSelection?: SignatureSelection | null;
    need: string;
    websites: string;
    net: string;
    host: string;
    usb: 'RO' | 'RW';
    fdInfo: string;
    email: string;
    emailType: 'PERSONAL' | 'SHARING';
    acct: 'NEW' | 'EXISTING';
    acctName: string;
    servers: NasServer[];
    folders: NasFolder[];
    shotUrls: string[];
    useAppApproval?: boolean;
    useSavedSignatureOpt?: boolean;
}

export const isLegacyEform = (form: Pick<EformForm, 'kind' | 'useAppApproval'>): boolean =>
    form.kind === 'SYNOLOGY_NAS' || Boolean(form.useAppApproval);

/** Which signers this requester has to name; the server decides it from their level and checks it again (`signer-policy.ts`). */
export type SignerPolicy = 'STANDARD' | 'GM_ONLY' | 'OPTIONAL';
export interface RequiredSigners { manager: boolean; gm: boolean }
export function requiredSigners(policy: SignerPolicy, kind: EformKind): RequiredSigners {
    if (policy === 'OPTIONAL') return { manager: false, gm: false };
    return { manager: !(policy === 'GM_ONLY' && kind === 'VPN'), gm: true };
}

/** Every kind but Synology NAS names its signers up front. */
export const needsApprovers = (kind: EformKind): boolean => kind !== 'SYNOLOGY_NAS';
export const approverSlotLabels = (kind: EformKind): [string, string] =>
    (kind === 'VPN' ? ['Atasan', 'GM'] : ['Atasan langsung', 'Atasan tidak langsung']);

const sameText = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
/** Same minimum as the server (`@MinLength(2)` on a typed signer). */
export const APPROVER_TEXT_MIN = 2;
const longEnough = (text: string): boolean => text.trim().length >= APPROVER_TEXT_MIN;
const pickReady = (pick?: ApproverPick): boolean => Boolean(pick && (pick.userId || (longEnough(pick.name) && longEnough(pick.jobTitle))));

/** Nothing picked or typed: fine for a signer that is not required. */
const pickEmpty = (pick?: ApproverPick): boolean => !pick || (!pick.userId && !pick.name.trim() && !pick.jobTitle.trim());
/** No signer at all: the request goes straight to ICT. */
export const withoutSigners = (form: Pick<EformForm, 'kind' | 'manager' | 'gm'>): boolean => needsApprovers(form.kind) && pickEmpty(form.manager) && pickEmpty(form.gm);

/** Why one signer slot is not usable yet; empty when it is. */
function pickProblem(pick: ApproverPick | undefined, label: string): string {
    if (pickReady(pick)) return '';
    if (pick?.manual) {
        if (!longEnough(pick.name)) return `${label}: nama lengkap minimal ${APPROVER_TEXT_MIN} huruf`;
        return `${label}: jabatan minimal ${APPROVER_TEXT_MIN} huruf`;
    }
    return `Pilih ${label.toLowerCase()} (atau isi nama dan jabatannya)`;
}

/** A signer who may not be one: the requester, or the same person twice. Shown as soon as it is picked, whatever else is still empty. */
export function approverConflict(form: Pick<EformForm, 'kind' | 'manager' | 'gm'>, requesterName: string, requesterId = ''): string {
    if (!needsApprovers(form.kind)) return '';
    const [first, second] = approverSlotLabels(form.kind);
    const [manager, gm] = [form.manager, form.gm].map((pick) => (pickReady(pick) ? pick : undefined));
    for (const [pick, label] of [[manager, first], [gm, second]] as const) {
        if (!pick) continue;
        if ((pick.userId && pick.userId === requesterId) || (requesterName && sameText(pick.name, requesterName))) return `${label} tidak boleh diri sendiri`;
    }
    if (!manager || !gm || !((manager.userId && manager.userId === gm.userId) || sameText(manager.name, gm.name))) return '';
    return `${first} dan ${form.kind === 'VPN' ? second : second.toLowerCase()} harus orang yang berbeda`;
}

/** What is wrong with the signers, in the words the form shows; empty when they are fine. One started by hand has to be finished. */
export function approverProblem(form: Pick<EformForm, 'kind' | 'manager' | 'gm'>, requesterName: string, requesterId = '', policy: SignerPolicy = 'STANDARD'): string {
    if (!needsApprovers(form.kind)) return '';
    const [first, second] = approverSlotLabels(form.kind);
    const required = requiredSigners(policy, form.kind);
    const manager = !required.manager && pickEmpty(form.manager) ? null : form.manager;
    const gm = !required.gm && pickEmpty(form.gm) ? null : form.gm;
    const missing = (manager === null ? '' : pickProblem(manager, first)) || (gm === null ? '' : pickProblem(gm, second));
    return missing || approverConflict(form, requesterName, requesterId);
}

/** `{ manager?, gm? }` of a request body: only slots that are ready, a registered user by id, a typed one by name + job title. */
function approversPayload(form: Pick<EformForm, 'kind' | 'manager' | 'gm'>): Record<string, unknown> {
    if (!needsApprovers(form.kind)) return {};
    const one = (pick?: ApproverPick) => (pick && pickReady(pick) ? (pick.userId ? { userId: pick.userId, ...(pick.jobTitle.trim() ? { jobTitle: pick.jobTitle.trim() } : {}) } : { name: pick.name.trim(), jobTitle: pick.jobTitle.trim() }) : undefined);
    const manager = one(form.manager);
    const gm = one(form.gm);
    return { ...(manager ? { manager } : {}), ...(gm ? { gm } : {}) };
}

export const emptyEform = (kind: EformKind, from: string): EformForm => ({
    kind, from, to: '', reason: '', dept: '', division: '', jobTitle: '', managerId: '', manager: emptyApprover(), gm: emptyApprover(), terms: false, signature: null, need: '', websites: '', net: '', host: '',
    usb: 'RO', fdInfo: '', email: '', emailType: 'PERSONAL', acct: 'NEW', acctName: '', servers: [], folders: [], shotUrls: [],
    useAppApproval: false, useSavedSignatureOpt: false,
});

/** The part before the @: lowercase letters, digits, dot, dash and underscore only. */
export const emailLocalPart = (raw: string): string => raw.toLowerCase().replace(/[^a-z0-9._-]/g, '');

const dayNumber = (isoDay: string): number => Date.parse(`${isoDay}T00:00:00Z`) / DAY_MS;
export const durationDays = (from: string, to: string): number => Math.round(dayNumber(to) - dayNumber(from));

/** Quick ends of the period: [label, code]. Flashdisk may be a day or a week; some kinds may be permanent. */
export function periodPresets(kind: EformKind): Array<[string, string]> {
    const presets: Array<[string, string]> = [];
    if (kind === 'FLASHDISK') presets.push(['+1 hari', 'd1'], ['+1 minggu', 'd7']);
    presets.push(['+1 bln', 'm1'], ['+3 bln', 'm3'], ['+6 bln', 'm6']);
    presets.push(PERMANENT_KINDS.includes(kind) ? ['Permanen', 'perm'] : ['+12 bln', 'm12']);
    return presets;
}

/** The end date a preset gives from `from`; null for permanent. */
export function presetDates(from: string, code: string): string | null {
    if (code === 'perm') return null;
    const date = new Date(`${from}T00:00:00Z`);
    const amount = Number(code.slice(1));
    if (code.startsWith('d')) date.setUTCDate(date.getUTCDate() + amount);
    else date.setUTCMonth(date.getUTCMonth() + amount);
    return date.toISOString().slice(0, 10);
}

/** The form's sections that can be incomplete, in the order the form checks them. */
export type EformSection = 'detail' | 'period' | 'reason' | 'terms' | 'approvers' | 'signature';

function detailProblem(form: EformForm): string {
    const { kind } = form;
    if (kind === 'VPN' && !form.need) return 'Pilih kebutuhan VPN';
    if (kind === 'WEBSITE' && !form.websites.trim()) return 'Isi website yang diminta';
    if (kind === 'NETWORK' && !form.net.trim()) return 'Isi tujuan jaringan';
    if (kind === 'FLASHDISK' && !form.host.trim()) return 'Isi hostname PC';
    if (kind === 'EMAIL' && !form.email) return 'Isi usulan alamat email';
    if (kind === 'SYNOLOGY_NAS' && form.folders.length === 0 && form.shotUrls.length === 0) return 'Tambahkan minimal satu folder atau screenshot';
    if (kind === 'SYNOLOGY_NAS' && form.acct === 'EXISTING' && !form.acctName.trim()) return 'Isi nama akun Synology';
    return '';
}

function periodProblem(form: EformForm): string {
    if (!form.to && !PERMANENT_KINDS.includes(form.kind)) return 'Isi tanggal selesai';
    if (form.to && form.to < form.from) return 'Tanggal selesai sebelum mulai';
    if (form.to && MAX12_KINDS.includes(form.kind) && durationDays(form.from, form.to) > MAX_DAYS) return 'Maksimal 12 bulan';
    return '';
}

/** What each section still lacks (empty when it is complete), in the order the form checks them. */
export function efSectionProblems(form: EformForm, editing = false, requesterName = '', requesterId = '', policy: SignerPolicy = 'STANDARD'): Array<[EformSection, string]> {
    return [
        ['detail', detailProblem(form)],
        ['period', periodProblem(form)],
        ['reason', form.reason.trim() ? '' : 'Isi keperluan'],
        ['terms', !editing && !form.terms ? 'Setujui syarat penggunaan' : ''],
        ['approvers', editing ? '' : approverProblem(form, requesterName, requesterId, policy)],
        ['signature', !editing && isLegacyEform(form) && !form.signatureSelection?.useSavedSignature && !form.signature ? 'Tanda tangan dulu' : ''],
    ];
}

/** The first thing still missing or wrong and the section it is in; null when the form can be sent. */
export function efFirstMissing(form: EformForm, editing = false, requesterName = '', requesterId = '', policy: SignerPolicy = 'STANDARD'): { section: EformSection; problem: string } | null {
    const hit = efSectionProblems(form, editing, requesterName, requesterId, policy).find(([, problem]) => problem);
    return hit ? { section: hit[0], problem: hit[1] } : null;
}

/** The first thing still missing or wrong, in the words the form shows; empty when it can be sent. */
export function efMissing(form: EformForm, editing = false, requesterName = '', requesterId = '', policy: SignerPolicy = 'STANDARD'): string {
    return efFirstMissing(form, editing, requesterName, requesterId, policy)?.problem ?? '';
}

/** Adds a folder unless it is empty or the same path is already asked on that server (any letter case). */
export function addNasFolder(folders: NasFolder[], next: NasFolder): { folders: NasFolder[] } | { error: string } {
    const path = next.path.trim();
    if (!path) return { error: 'Isi path folder' };
    if (folders.some((f) => f.srv === next.srv && f.path.toLowerCase() === path.toLowerCase())) return { error: 'Folder sudah ada' };
    return { folders: [...folders, { ...next, path }] };
}

const NEED_LABEL: Record<string, string> = { REMOTE: 'Remote PC Kantor', NETWORK: 'Akses Jaringan Kantor' };

/** The type-specific form data under the keys the document, the ticket card and IT's pages read. */
function typeData(form: EformForm, editing: boolean): Record<string, unknown> {
    switch (form.kind) {
        case 'VPN': return {
            kebutuhanAkses: NEED_LABEL[form.need] ?? form.need,
            ...((form.need === 'REMOTE' || editing) && form.host.trim() ? { hostname: form.host.trim() } : {}),
        };
        case 'FLASHDISK': return { hostname: form.host.trim(), accessLevel: form.usb === 'RW' ? 'READ_WRITE' : 'READ_ONLY', ...(form.fdInfo.trim() ? { flashdiskInfo: form.fdInfo.trim() } : {}) };
        case 'EMAIL': return { proposedEmail: form.email, emailDomain: EMAIL_DOMAIN, emailAddress: `${form.email}${EMAIL_DOMAIN}`, accountType: form.emailType };
        case 'SYNOLOGY_NAS': return {
            nasSelections: form.folders.map((f) => ({ nasId: f.srv, nasName: f.srv, folderPath: f.path, accessLevel: f.rw === 'RW' ? 'READ_WRITE' : 'READ_ONLY' })),
            ...(form.shotUrls.length ? { screenshots: form.shotUrls } : {}),
        };
        default: return {};
    }
}

/** Body of POST /request-flow/eform/preview-pdf (whitelisted DTO fields only). */
export function toPreviewPdfPayload(form: EformForm): Record<string, unknown> {
    const legacy = isLegacyEform(form);
    return {
        formType: form.kind,
        requesterDepartment: form.dept.trim() || undefined,
        requesterDivision: form.division.trim() || undefined,
        requesterJobTitle: form.jobTitle.trim() || undefined,
        startDate: form.from,
        ...(form.to ? { endDate: form.to } : {}),
        formData: { alasan: form.reason.trim() || '-', ...typeData(form, false) },
        ...(form.kind === 'WEBSITE' ? { requestedWebsites: form.websites.split(/\n|,/).map((x) => x.trim()).filter(Boolean).join(', ') } : {}),
        ...(form.kind === 'NETWORK' ? { networkPurpose: form.net.trim() } : {}),
        ...(form.kind === 'SYNOLOGY_NAS' ? {
            synologyAccountStatus: form.acct === 'EXISTING' ? 'EXISTING_ACCOUNT' : 'NEW_ACCOUNT',
            ...(form.acct === 'EXISTING' && form.acctName.trim() ? { synologyAccountName: form.acctName.trim() } : {}),
            selectedNasServers: form.servers,
        } : {}),
        useAppApproval: Boolean(form.useAppApproval),
        ...approversPayload(form),
        ...(!legacy && form.useSavedSignatureOpt ? { useSavedSignature: true } : {}),
    };
}

/** The body of POST /request-flow/eform. */
export function toEformPayload(form: EformForm, requesterName: string, editing = false): Record<string, unknown> {
    const legacy = isLegacyEform(form);
    const sigPayload = legacy
        ? toSignaturePayload(
            form.signatureSelection ??
                (form.signature
                    ? { signatureData: form.signature, useSavedSignature: false, signatureSource: 'draw', saveForNext: false }
                    : null),
        )
        : !editing && form.useSavedSignatureOpt
        ? { useSavedSignature: true, signatureSource: 'saved' as const }
        : {};

    return {
        formType: form.kind,
        requesterName,
        requesterDepartment: form.dept.trim(),
        requesterDivision: form.division.trim(),
        requesterJobTitle: form.jobTitle.trim(),
        startDate: form.from,
        ...(form.to ? { endDate: form.to } : {}),
        formData: { alasan: form.reason.trim(), ...typeData(form, editing) },
        ...(form.kind === 'WEBSITE' ? { requestedWebsites: form.websites.split(/\n|,/).map((x) => x.trim()).filter(Boolean).join(', ') } : {}),
        ...(form.kind === 'NETWORK' ? { networkPurpose: form.net.trim() } : {}),
        ...(form.kind === 'SYNOLOGY_NAS' ? {
            synologyAccountStatus: form.acct === 'EXISTING' ? 'EXISTING_ACCOUNT' : 'NEW_ACCOUNT',
            ...(form.acct === 'EXISTING' ? { synologyAccountName: form.acctName.trim() } : {}),
            selectedNasServers: form.servers,
        } : {}),
        termsAccepted: form.terms,
        ...(!editing ? { useAppApproval: Boolean(form.useAppApproval) } : {}),
        ...(!needsApprovers(form.kind) && legacy && form.managerId ? { managerId: form.managerId } : {}),
        ...(editing ? {} : approversPayload(form)),
        ...sigPayload,
    };
}
