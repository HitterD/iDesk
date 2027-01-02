import { EFormType } from '../../eform-request/entities/eform-request.entity';
import type { EFormSignerMode } from '../../users/eform-signer-mode';
import type { ApprovalRoute } from './approval-route';
import type { ApprovalStep } from './approval-phase';

/**
 * Who has to sign an e-form, decided by the requester's level (owner, 2026-12-28):
 * STANDARD (up to assistant manager): both signers (VPN_2027: Kadep or Kadiv, plus GM).
 * GM_ONLY (manager, Kadep, Kadiv): on a VPN form only the GM, elsewhere both.
 * OPTIONAL (GM, directors and above): nobody has to be named, whatever the form.
 * Kept on the flow as it was when the request was filed; null on requests from before this rule.
 */
export type SignerPolicy = 'STANDARD' | 'GM_ONLY' | 'OPTIONAL';

/** Per-request rule version stored on `request_flows.signerRuleVersion`; NULL = legacy (2 columns). */
export type SignerRuleVersion = 'VPN_2027';
export const VPN_2027_RULE_VERSION: SignerRuleVersion = 'VPN_2027';
export const isVpn2027 = (flow?: { signerRuleVersion?: string | null } | null): boolean =>
    flow?.signerRuleVersion === VPN_2027_RULE_VERSION;

/** What the rule reads from the requester's account; never from the job title typed on the form. */
export interface SignerProfile { employeeId?: string | null; jobTitle?: string | null; eformSignerMode?: EFormSignerMode | null }
export const SIGNER_PROFILE_FIELDS = ['employeeId', 'jobTitle', 'eformSignerMode'] as const;

const MANAGER_LEVEL_TOKENS = [
    'MANAGER', 'KADEP', 'KADIV',
    'KEPALA (?:DEPARTEMEN|DEPT|DIVISI|DIV)',
    '(?:DEPARTMENT|DEPT|DIVISION|DIV) HEAD',
    'HEAD OF (?:DEPARTEMEN|DEPARTMENT|DEPT|DIVISI|DIVISION|DIV)',
] as const;

/** The job itself; the last one in the title is what the person does ("PROJECT MANAGEMENT OFFICE MANAGER"). */
const JOB = new RegExp(`\\b(?:${[
    'GENERAL MANAGER', 'GM', ...MANAGER_LEVEL_TOKENS,
    'DIRECTOR', 'DIREKTUR(?: UTAMA)?', 'COMMISSIONER', 'KOMISARIS(?: UTAMA)?', 'CEO', 'COO', 'CFO', 'CTO', 'CIO', 'CMO',
    'CHIEF (?:EXECUTIVE|OPERATING|FINANCIAL|FINANCE|TECHNOLOGY|INFORMATION|COMMERCIAL|MARKETING) OFFICER',
].join('|')})\\b`, 'g');
const MANAGER_JOB_RE = new RegExp(`^(?:${MANAGER_LEVEL_TOKENS.join('|')})$`);
const isManagerJob = (job: string): boolean => MANAGER_JOB_RE.test(job);
const KADEP_KADIV_TOKENS = MANAGER_LEVEL_TOKENS.filter((token) => token !== 'MANAGER');
const KADEP_KADIV_RE = new RegExp(`^(?:${KADEP_KADIV_TOKENS.join('|')})$`);
const isKadepOrKadivJob = (job: string): boolean => KADEP_KADIV_RE.test(job);
/** Only as the whole title: "BOD HELPER" works for them. */
const BOARD = /^(?:BOD|BOARD OF DIRECTORS?)$/;

/** Any of these, anywhere in the title, makes it a lower level, a stand-in, or someone working for the manager or director. */
const NOT_THE_JOB_ITSELF = new RegExp(`\\b(?:${[
    'ASS?IS?T\\w*', 'ASST', 'ASS', 'AST', 'ASSOC', 'ASSOCIATE', 'DEPUTY', 'DPTY', 'DEP', 'VICE', 'VP', 'WAKIL', 'WK', 'SUB', 'JUNIOR', 'JR', 'TRAINEE', 'INTERN', 'MAGANG', 'CALON', 'CANDIDATE',
    'ACTING', 'ACT', 'INTERIM', 'PEJABAT', 'SEMENTARA', 'PJS', 'PJ', 'PLT', 'PLH', 'PGS', 'EX', 'MANTAN', 'FORMER', 'STAFF?', 'SUPERVISOR', 'SPV', 'COORDINATOR', 'KOORDINATOR', 'LEADER', 'FOREMAN', 'OPERATOR', 'CLERK', 'TECHNICIAN', 'TEKNISI',
    'ANALYST', 'SPECIALIST', 'SECR\\w*', 'SEC', 'SEKR\\w*', 'SEKPRI', 'SPRI', 'ASPRI', 'ADM', 'ADMIN', 'ADMINISTRASI', 'ADMINISTRATOR', 'PA', 'TO', 'HELPER', 'AIDE', 'AJUDAN', 'DRIVER', 'SOPIR', 'SUPIR', 'PENGEMUDI', 'BOY', 'OB', 'KURIR', 'COURIER', 'MESSENGER',
    'PENGAWAL', 'BODYGUARD', 'RESEPSIONIS', 'RECEPTIONIST', 'KANTOR', 'TIM', 'PROTOCOL', 'PROTOKOL', 'TEST', 'TESTING', 'NOTULIS', 'PEMBANTU',
].join('|')})\\b|\\bOF (?:THE )?(?:GENERAL MANAGER|GM|MANAGER|KADEP|KADIV|KEPALA (?:DEPARTEMEN|DEPT|DIVISI|DIV)|(?:DEPARTMENT|DEPT|DIVISION|DIV) HEAD|DIRECTOR|DIREKTUR)\\b|\\bOFFICE OF\\b`);

/**
 * Departments, fields and places. Before MANAGER anything may stand, after it only these: "MANAGER PRODUKSI" is a manager,
 * "MANAGER TESTING" is not. Beside a GM or director only these on either side, since that level needs nobody to sign and
 * the ways to write "secretary of" have no end. "MANAJER UMUM" is left
 * out on purpose: it means a GM, or the manager of Umum.
 */
const FIELD_WORDS: ReadonlySet<string> = new Set([
    'OF', 'AND', 'DAN', 'IN', 'SJA', 'PLANT', 'PABRIK', 'AREA', 'REGIONAL', 'NATIONAL', 'DIVISI', 'DIVISION', 'DIV', 'DEPARTEMEN', 'DEPARTMENT', 'DEPT', 'MANAGEMENT',
    'JAKARTA', 'KARAWANG', 'SEMARANG', 'SUKODONO', 'SEPANJANG', 'SURABAYA',
    'FINANCE', 'FINANCIAL', 'KEUANGAN', 'ACCOUNTING', 'AKUNTANSI', 'TAX', 'PAJAK', 'COSTING', 'TREASURY', 'AUDIT', 'LEGAL', 'DAFT',
    'HUMAN', 'CAPITAL', 'RESOURCE', 'RESOURCES', 'HC', 'HR', 'HRD', 'HCBP', 'COMPENSATION', 'BENEFIT', 'DEVELOPMENT', 'SERVICES', 'HSE', 'GENERAL', 'AFFAIRS', 'GA',
    'ICT', 'IT', 'INFORMATION', 'SYSTEM', 'SYSTEMS', 'TECHNOLOGY', 'NETWORK', 'INFRASTRUCTURE',
    'MARKETING', 'PEMASARAN', 'BRAND', 'PRODUCT', 'DIGITAL', 'DESIGN', 'COMMERCIAL', 'COMMERCE', 'SALES', 'PENJUALAN', 'MODERN', 'TRADE', 'EXPORT', 'EKSPOR', 'DISTRIBUTION', 'DISTRIBUSI',
    'OPERATION', 'OPERATIONS', 'OPERATIONAL', 'OPERASIONAL', 'OPERASI', 'EXCELLENCE', 'PRODUCTION', 'PRODUKSI', 'MAINTENANCE', 'UTILITY', 'ENGINEERING', 'TEKNIK', 'MANUFACTURING', 'FACTORY',
    'QUALITY', 'CONTROL', 'ASSURANCE', 'QA', 'QC', 'WAREHOUSE', 'GUDANG', 'LOGISTIC', 'LOGISTICS', 'LOGISTIK', 'PPIC', 'SUPPLY', 'CHAIN', 'PLANNING',
    'PROCUREMENT', 'PURCHASING', 'PEMBELIAN', 'COMMODITY', 'INDIRECT', 'RAW', 'MATERIAL', 'RESEARCH', 'R', 'D', 'G', 'BUSINESS', 'BISNIS', 'STRATEGIC', 'STRATEGY',
]);

/** What may stand before a GM or director besides a field. */
const RANKS: ReadonlySet<string> = new Set(['SENIOR', 'SR', 'PRESIDENT', 'PRESIDEN', 'MANAGING', 'EXECUTIVE']);

export type TitleLevel = 'GM_AND_ABOVE' | 'MANAGER' | 'OTHER';

const wordsOf = (text: string): string[] => text.split(' ').filter(Boolean);
const isField = (word: string): boolean => /^\d+$/.test(word) || FIELD_WORDS.has(word);

/** "FINANCE & ADMIN GM": joined to a known field ADMIN is a field too. On its own ("ADMIN GM") it is someone working for them. */
const withoutAdminField = (title: string): string => title
    .replace(/\b(\w+)\s*(?:&|\bAND\b|\bDAN\b)\s*ADMIN\b/g, (all, field: string) => (FIELD_WORDS.has(field) ? field : all))
    .replace(/\bADMIN\s*(?:&|\bAND\b|\bDAN\b)\s*(\w+)/g, (all, field: string) => (FIELD_WORDS.has(field) ? field : all));

/** Upper case, single spaces, one spelling of manager. */
const normalized = (title: string): string => withoutAdminField(title.toUpperCase()).replace(/[^A-Z0-9]+/g, ' ').trim()
    .replace(/\b(?:MANAJER|MGR)\b/g, 'MANAGER').replace(/\bG M\b/g, 'GM');

/** The words beside a GM or director that are no known field. */
const strangersBeside = (title: string): string[] => wordsOf(title.replace(JOB, ' ')).filter((word) => !isField(word) && !RANKS.has(word));

/** Why a title that names a GM or director does not count as one: these words. Empty when that is not the reason. */
export function unknownFieldsOf(jobTitle: string | null | undefined): string[] {
    const title = normalized(jobTitle ?? '');
    const jobs: string[] = title.match(JOB) ?? [];
    return jobs.length > 0 && !jobs.some(isManagerJob) && !NOT_THE_JOB_ITSELF.test(title) ? strangersBeside(title) : [];
}

/** The level a job title clearly names. Any doubt is OTHER, which needs both signers: the admin can set the account by hand. */
export function titleLevel(jobTitle: string | null | undefined): TitleLevel {
    const whole = normalized(jobTitle ?? '');
    if (NOT_THE_JOB_ITSELF.test(whole)) return 'OTHER';
    if (BOARD.test(whole)) return 'GM_AND_ABOVE';
    const jobs = [...whole.matchAll(JOB)];
    if (jobs.length === 0) return 'OTHER';
    if (!jobs.some(([job]) => isManagerJob(job))) {
        return strangersBeside(whole).length === 0 ? 'GM_AND_ABOVE' : 'OTHER';
    }
    // For a manager/Kadep/Kadiv, what stands in brackets only explains the job: "WAREHOUSE MANAGER (HEAD OFFICE)".
    const title = normalized((jobTitle ?? '').replace(/\([^)]*\)?/g, ' '));
    const titleJobs = [...title.matchAll(JOB)];
    const job = titleJobs.at(-1);
    if (!job || !wordsOf(title.slice(job.index! + job[0].length)).every(isField)) return 'OTHER';
    // Unlike plain MANAGER, Kadep/Kadiv titles must not carry unknown words before the title either.
    if (titleJobs.some(([match]) => isKadepOrKadivJob(match)) && strangersBeside(title).length > 0) return 'OTHER';
    return 'MANAGER';
}

const POLICY_OF_LEVEL: Record<TitleLevel, SignerPolicy> = { GM_AND_ABOVE: 'OPTIONAL', MANAGER: 'GM_ONLY', OTHER: 'STANDARD' };

/**
 * The admin's choice wins. Otherwise the job title counts only on an account with a NIK: there it comes from HRIS or an
 * admin (see `profile-lock.util`), while anyone without one can type their own title in their profile.
 */
export function signerPolicyOf(profile: SignerProfile | null | undefined): SignerPolicy {
    const mode = profile?.eformSignerMode ?? 'AUTO';
    if (mode !== 'AUTO') return mode;
    return profile?.employeeId?.trim() ? POLICY_OF_LEVEL[titleLevel(profile.jobTitle)] : 'STANDARD';
}

export interface RequiredSigners {
    manager: boolean;
    gm: boolean;
    /** Present on VPN_2027 rules; `oneOfManagerOrKadiv` means either Kadep (`manager`) or Kadiv must be filled. */
    kadiv?: boolean;
    oneOfManagerOrKadiv?: boolean;
}

export function requiredSigners(
    policy: SignerPolicy,
    formType: EFormType,
    ruleVersion?: SignerRuleVersion | null,
): RequiredSigners {
    if (ruleVersion === VPN_2027_RULE_VERSION && formType === EFormType.VPN) {
        if (policy === 'OPTIONAL') return { manager: false, kadiv: false, gm: false, oneOfManagerOrKadiv: false };
        return { manager: false, kadiv: false, gm: true, oneOfManagerOrKadiv: policy === 'STANDARD' };
    }
    if (policy === 'OPTIONAL') return { manager: false, gm: false };
    return { manager: !(policy === 'GM_ONLY' && formType === EFormType.VPN), gm: true };
}

/** The route of a new request from who was named. There is no "GM only" route: the missing name says it (`omittedSigners`). */
export const routeOfSigners = (named: { manager: unknown; kadiv?: unknown; gm: unknown }): ApprovalRoute =>
    (named.gm ? 'MANAGER_GM' : named.manager || named.kadiv ? 'MANAGER' : 'NONE');

export interface NamedSigners {
    signerPolicy?: SignerPolicy | null;
    signerRuleVersion?: SignerRuleVersion | null;
    managerId?: string | null;
    managerName?: string | null;
    kadivId?: string | null;
    kadivName?: string | null;
    gmId?: string | null;
    gmName?: string | null;
}

/** Signers left out on purpose: they are not printed, asked or waited for. A request from before the rule never has any. */
export function omittedSigners(flow: NamedSigners): ApprovalStep[] {
    if (!flow.signerPolicy) return [];
    return [
        ...(flow.managerId || flow.managerName ? [] : ['MANAGER' as const]),
        ...(flow.gmId || flow.gmName ? [] : ['GM' as const]),
    ];
}

/** Nobody has to sign: the request goes straight to ICT and its final document is the filled system form. */
export const needsNoSignedForm = (flow: NamedSigners): boolean => (
    isVpn2027(flow)
        ? !(flow.managerId || flow.managerName || flow.kadivId || flow.kadivName || flow.gmId || flow.gmName)
        : omittedSigners(flow).length === 2
);
