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

const GM_AND_ABOVE: readonly RegExp[] = [
    /^(?:SENIOR |SR )?(?:GENERAL MANAGER|GM)\b/,
    /\bGENERAL MANAGER$/,
    /^(?:PRESIDENT |PRESIDEN |MANAGING |EXECUTIVE )?(?:DIRECTOR|DIREKTUR)\b/,
    /^(?:PRESIDENT |PRESIDEN )?(?:COMMISSIONER|KOMISARIS)\b/,
    /^(?:BOD|BOARD OF DIRECTORS?)\b/,
    /^CHIEF (?:EXECUTIVE|OPERATING|FINANCIAL|FINANCE|TECHNOLOGY|INFORMATION|COMMERCIAL|MARKETING) OFFICER\b/,
    /^(?:CEO|COO|CFO|CTO|CIO|CMO)$/,
];
/** The job itself, at the start or the end: "MANAGER PRODUKSI", "FINANCIAL MANAGER". "MANAGEMENT" is a department. */
const MANAGER = /^(?:SENIOR |SR )?MANAGER\b|\bMANAGER$/;
/** Beside "manager" these leave open which level is meant (also "MANAJER UMUM": a GM, or the manager of Umum). */
const NOT_ONE_LEVEL = /\bMANAGER UMUM\b|\b(?:GM|DIRECTOR|DIREKTUR|DIREKSI|BOD|PROJECT|PROYEK|ACCOUNT|COMMUNITY|SHIFT|DUTY)\b/;
/** Any of these makes it another job (an assistant, a deputy, a secretary, staff) or one we are not sure of. */
const NOT_THE_JOB_ITSELF = new RegExp(`\\b(?:${[
    'ASSISTANT', 'ASISTEN', 'ASSOCIATE', 'ASSIST', 'ASSIS', 'ASST', 'ASS', 'AST', 'ASMEN', 'DEPUTY', 'DEP', 'VICE', 'WAKIL', 'WK', 'SUB', 'ACTING', 'PJS', 'PJ', 'PLT', 'PLH', 'PGS', 'CALON', 'CANDIDATE',
    'TRAINEE', 'INTERN', 'MAGANG', 'JUNIOR', 'JR', 'EX', 'MANTAN', 'FORMER', 'SECRETARY', 'SEKRETARIS', 'SECRETARIAT', 'SEKRETARIAT', 'STAFF', 'STAF', 'ADMIN', 'ADMINISTRATION', 'ADMINISTRATOR',
    'OFFICE', 'SUPPORT', 'DRIVER', 'SUPIR', 'SOPIR', 'COORDINATOR', 'KOORDINATOR', 'SUPERVISOR', 'SPV', 'LEADER', 'FOREMAN', 'OPERATOR', 'TEKNISI', 'TECHNICIAN', 'ENGINEER', 'CLERK', 'ANALYST',
    'SPECIALIST', 'KEPALA', 'HEAD', 'TO',
].join('|')})\\b`);

export type TitleLevel = 'GM_AND_ABOVE' | 'MANAGER' | 'OTHER';

/** The level a job title clearly names. Any doubt is OTHER, which needs both signers: the admin can set the account by hand. */
export function titleLevel(jobTitle: string | null | undefined): TitleLevel {
    const title = (jobTitle ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').replace(/\bMANAJER\b/g, 'MANAGER').trim();
    if (NOT_THE_JOB_ITSELF.test(title)) return 'OTHER';
    const otherManagers = (title.replace('GENERAL MANAGER', '').match(/\bMANAGER\b/g) ?? []).length;
    if (GM_AND_ABOVE.some((known) => known.test(title))) return otherManagers === 0 ? 'GM_AND_ABOVE' : 'OTHER';
    if (title.includes('GENERAL MANAGER') || NOT_ONE_LEVEL.test(title)) return 'OTHER';
    return otherManagers === 1 && MANAGER.test(title) ? 'MANAGER' : 'OTHER';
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
