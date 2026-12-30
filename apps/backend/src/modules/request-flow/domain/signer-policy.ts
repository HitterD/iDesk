import { EFormType } from '../../eform-request/entities/eform-request.entity';
import type { EFormSignerMode } from '../../users/eform-signer-mode';
import type { ApprovalRoute } from './approval-route';
import type { ApprovalStep } from './approval-phase';

/**
 * Who has to sign an e-form, decided by the requester's level (owner, 2026-12-28):
 * STANDARD (up to assistant manager): both signers. GM_ONLY (manager): on a VPN form only the GM, elsewhere both.
 * OPTIONAL (GM, directors and above): nobody has to be named, whatever the form.
 * Kept on the flow as it was when the request was filed; null on requests from before this rule.
 */
export type SignerPolicy = 'STANDARD' | 'GM_ONLY' | 'OPTIONAL';

/** What the rule reads from the requester's account; never from the job title typed on the form. */
export interface SignerProfile { employeeId?: string | null; jobTitle?: string | null; eformSignerMode?: EFormSignerMode | null }
export const SIGNER_PROFILE_FIELDS = ['employeeId', 'jobTitle', 'eformSignerMode'] as const;

/** The job itself; the last one in the title is what the person does ("PROJECT MANAGEMENT OFFICE MANAGER"). */
const JOB = new RegExp(`\\b(?:${[
    'GENERAL MANAGER', 'GM', 'MANAGER', 'DIRECTOR', 'DIREKTUR(?: UTAMA)?', 'COMMISSIONER', 'KOMISARIS(?: UTAMA)?', 'CEO', 'COO', 'CFO', 'CTO', 'CIO', 'CMO',
    'CHIEF (?:EXECUTIVE|OPERATING|FINANCIAL|FINANCE|TECHNOLOGY|INFORMATION|COMMERCIAL|MARKETING) OFFICER',
].join('|')})\\b`, 'g');
/** Only as the whole title: "BOD HELPER" works for them. */
const BOARD = /^(?:BOD|BOARD OF DIRECTORS?)$/;

/** Any of these, anywhere in the title, makes it a lower level, a stand-in, or someone working for the manager or director. */
const NOT_THE_JOB_ITSELF = new RegExp(`\\b(?:${[
    'ASS?IST\\w*', 'ASST', 'ASS', 'AST', 'ASSOCIATE', 'DEPUTY', 'DEP', 'VICE', 'WAKIL', 'WK', 'SUB', 'JUNIOR', 'JR', 'TRAINEE', 'INTERN', 'MAGANG', 'CALON', 'CANDIDATE',
    'ACTING', 'PJS', 'PJ', 'PLT', 'PLH', 'PGS', 'EX', 'MANTAN', 'FORMER', 'STAFF?', 'SUPERVISOR', 'SPV', 'COORDINATOR', 'KOORDINATOR', 'LEADER', 'FOREMAN', 'OPERATOR', 'CLERK', 'TECHNICIAN', 'TEKNISI',
    'ANALYST', 'SPECIALIST', 'SECRET\\w*', 'SEKRET\\w*', 'ADMIN', 'ADMINISTRATOR', 'PA', 'TO', 'HELPER', 'AIDE', 'AJUDAN', 'DRIVER', 'SOPIR', 'SUPIR', 'PENGEMUDI', 'PROTOCOL', 'PROTOKOL', 'TEST', 'TESTING',
].join('|')})\\b|\\bOF (?:THE )?(?:GENERAL MANAGER|GM|MANAGER|DIRECTOR|DIREKTUR)\\b|\\b(?:ART|CREATIVE) DIRECTOR\\b`);

/**
 * Before the job any field may stand, so no list is needed there. After it only these departments, fields and places:
 * "MANAGER PRODUKSI" is a manager, while "GM OFFICE" or "DIRECTOR SECURITY" is somebody else. "MANAJER UMUM" is left
 * out on purpose: it means a GM, or the manager of Umum.
 */
const FIELD_WORDS: ReadonlySet<string> = new Set([
    'OF', 'AND', 'DAN', 'SJA', 'PLANT', 'PABRIK', 'AREA', 'REGIONAL', 'NATIONAL', 'DIVISI', 'DIVISION', 'DEPARTEMEN', 'DEPARTMENT', 'DEPT', 'MANAGEMENT',
    'JAKARTA', 'KARAWANG', 'SEMARANG', 'SUKODONO', 'SEPANJANG', 'SURABAYA',
    'FINANCE', 'FINANCIAL', 'KEUANGAN', 'ACCOUNTING', 'AKUNTANSI', 'TAX', 'PAJAK', 'COSTING', 'TREASURY', 'AUDIT', 'LEGAL', 'DAFT',
    'HUMAN', 'CAPITAL', 'RESOURCE', 'RESOURCES', 'HC', 'HR', 'HRD', 'HCBP', 'COMPENSATION', 'BENEFIT', 'DEVELOPMENT', 'SERVICES', 'HSE', 'GENERAL', 'AFFAIRS', 'GA',
    'ICT', 'IT', 'INFORMATION', 'SYSTEM', 'SYSTEMS', 'TECHNOLOGY', 'NETWORK', 'INFRASTRUCTURE',
    'MARKETING', 'PEMASARAN', 'BRAND', 'PRODUCT', 'DIGITAL', 'DESIGN', 'COMMERCIAL', 'COMMERCE', 'SALES', 'PENJUALAN', 'MODERN', 'TRADE', 'EXPORT', 'EKSPOR', 'DISTRIBUTION', 'DISTRIBUSI',
    'OPERATION', 'OPERATIONS', 'OPERATIONAL', 'OPERASIONAL', 'OPERASI', 'EXCELLENCE', 'PRODUCTION', 'PRODUKSI', 'MAINTENANCE', 'UTILITY', 'ENGINEERING', 'TEKNIK', 'MANUFACTURING', 'FACTORY',
    'QUALITY', 'CONTROL', 'ASSURANCE', 'QA', 'QC', 'WAREHOUSE', 'GUDANG', 'LOGISTIC', 'LOGISTICS', 'LOGISTIK', 'PPIC', 'SUPPLY', 'CHAIN', 'PLANNING',
    'PROCUREMENT', 'PURCHASING', 'PEMBELIAN', 'COMMODITY', 'INDIRECT', 'RAW', 'MATERIAL', 'RESEARCH', 'R', 'D', 'BUSINESS', 'BISNIS', 'STRATEGIC', 'STRATEGY',
]);

export type TitleLevel = 'GM_AND_ABOVE' | 'MANAGER' | 'OTHER';

/** Upper case, single spaces, one spelling of manager. */
const normalized = (title: string): string => title.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()
    .replace(/\b(?:MANAJER|MGR)\b/g, 'MANAGER').replace(/\bG M\b/g, 'GM');

/** The level a job title clearly names. Any doubt is OTHER, which needs both signers: the admin can set the account by hand. */
export function titleLevel(jobTitle: string | null | undefined): TitleLevel {
    const whole = jobTitle ?? '';
    if (NOT_THE_JOB_ITSELF.test(normalized(whole))) return 'OTHER';
    // What stands in brackets only explains the job.
    const title = normalized(whole.replace(/\([^)]*\)?/g, ' '));
    if (BOARD.test(title)) return 'GM_AND_ABOVE';
    const jobs = [...title.matchAll(JOB)];
    const last = jobs.at(-1);
    if (!last) return 'OTHER';
    const after = title.slice(last.index! + last[0].length).split(' ').filter(Boolean);
    if (!after.every((word) => /^\d+$/.test(word) || FIELD_WORDS.has(word))) return 'OTHER';
    return jobs.some(([job]) => job === 'MANAGER') ? 'MANAGER' : 'GM_AND_ABOVE';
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

export interface RequiredSigners { manager: boolean; gm: boolean }

export function requiredSigners(policy: SignerPolicy, formType: EFormType): RequiredSigners {
    if (policy === 'OPTIONAL') return { manager: false, gm: false };
    return { manager: !(policy === 'GM_ONLY' && formType === EFormType.VPN), gm: true };
}

/** The route of a new request from who was named. There is no "GM only" route: the missing name says it (`omittedSigners`). */
export const routeOfSigners = (named: { manager: unknown; gm: unknown }): ApprovalRoute =>
    (named.gm ? 'MANAGER_GM' : named.manager ? 'MANAGER' : 'NONE');

export interface NamedSigners { signerPolicy?: SignerPolicy | null; managerId?: string | null; managerName?: string | null; gmId?: string | null; gmName?: string | null }

/** Signers left out on purpose: they are not printed, asked or waited for. A request from before the rule never has any. */
export function omittedSigners(flow: NamedSigners): ApprovalStep[] {
    if (!flow.signerPolicy) return [];
    return [
        ...(flow.managerId || flow.managerName ? [] : ['MANAGER' as const]),
        ...(flow.gmId || flow.gmName ? [] : ['GM' as const]),
    ];
}

/** Nobody has to sign: the request goes straight to ICT and its final document is the filled system form. */
export const needsNoSignedForm = (flow: NamedSigners): boolean => omittedSigners(flow).length === 2;
