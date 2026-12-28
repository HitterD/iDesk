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

/** The job itself, at the start of the title or (also as "SUPPLY CHAIN GENERAL MANAGER") at the end. */
const GM_AND_ABOVE: readonly RegExp[] = [
    /^(?:SENIOR |SR )?(?:GENERAL MANAGER|GM)\b/,
    /\bGENERAL MANAGER$/,
    /^(?:PRESIDENT |PRESIDEN |MANAGING |EXECUTIVE )?(?:DIRECTOR|DIREKTUR)\b(?: UTAMA\b)?/,
    /^(?:PRESIDENT |PRESIDEN )?(?:COMMISSIONER|KOMISARIS)\b(?: UTAMA\b)?/,
    /^(?:BOD|BOARD OF DIRECTORS?|CEO|COO|CFO|CTO|CIO|CMO)$/,
    /^CHIEF (?:EXECUTIVE|OPERATING|FINANCIAL|FINANCE|TECHNOLOGY|INFORMATION|COMMERCIAL|MARKETING) OFFICER$/,
];
const MANAGER: readonly RegExp[] = [/^(?:SENIOR |SR )?MANAGER\b/, /\b(?:SENIOR |SR )?MANAGER$/];

/**
 * The only words that may stand beside the job: a department, a field or a place. A list of forbidden words would never
 * be complete ("BOD HELPER" and "MANAGER TESTING" are real titles here), so an unknown word means: not sure. Left out
 * on purpose because they leave the level open: PROJECT, ACCOUNT, SHIFT, SECURITY, UMUM.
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

/** Whether the title is this job with nothing but known fields beside it. */
const names = (title: string, job: readonly RegExp[]): boolean => job.some((known) => known.test(title)
    && title.replace(known, ' ').split(' ').every((word) => word === '' || /^\d+$/.test(word) || FIELD_WORDS.has(word)));

/** The level a job title clearly names. Any doubt is OTHER, which needs both signers: the admin can set the account by hand. */
export function titleLevel(jobTitle: string | null | undefined): TitleLevel {
    const title = (jobTitle ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').replace(/\bMANAJER\b/g, 'MANAGER').trim();
    if (names(title, GM_AND_ABOVE)) return 'GM_AND_ABOVE';
    // "GENERAL MANAGER" beside something unknown is not simply a manager either.
    return !title.includes('GENERAL MANAGER') && names(title, MANAGER) ? 'MANAGER' : 'OTHER';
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
