import type React from 'react';
import { Boxes, Cloud, Code2, Cpu, Database, FileText, Globe, HardDrive, HelpCircle, Layers, Lock, Monitor, Network, Radio, Server, Settings, Shield, Smartphone, Terminal, Ticket, Wifi, Zap } from 'lucide-react';
import type { TicketModule } from '@/types/ticket.types';
import { DEFAULT_SERVICE_SCOPE, type ServiceScope } from '@/lib/constants/service-scope';

export const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
    Ticket, Database, Code2, Smartphone, Network, Server, Wifi, Shield, Cpu, Monitor, HardDrive,
    Terminal, HelpCircle, Zap, Cloud, Lock, Settings, Radio, FileText, Boxes, Layers, Globe,
};

/** Stored colour keys (kept for existing data) mapped to the app palette. Purple and indigo show as navy and sapphire. */
export const MODULE_HUE: Record<string, string> = {
    blue: 'var(--dash-blue)', purple: 'var(--dash-navy)', sky: 'var(--dash-sky)', emerald: 'var(--dash-green)', amber: 'var(--dash-orange)',
    rose: 'var(--dash-red)', indigo: 'hsl(var(--idesk-sapphire))', teal: 'var(--dash-teal)', orange: 'var(--dash-brown)',
};

export const hueStyle = (key: string): React.CSSProperties => ({ ['--c' as string]: MODULE_HUE[key] || MODULE_HUE.blue });

export const ALL_ROLES = [
    { value: 'ADMIN', label: 'Admin' },
    { value: 'AGENT_ORACLE', label: 'Agent Oracle / Web' },
    { value: 'AGENT_MOBILE_DEV', label: 'Agent Mobile Dev' },
    { value: 'AGENT_WEB_DEV', label: 'Agent Web Dev' },
    { value: 'AGENT_OPERATIONAL_SUPPORT', label: 'Ops Support' },
    { value: 'AGENT', label: 'Agent (umum)' },
    { value: 'AGENT_ADMIN', label: 'Agent Admin' },
    { value: 'MANAGER', label: 'Manager' },
    { value: 'USER', label: 'User / pemohon' },
] as const;

export const ALL_HANDLING_TEAMS = [
    { value: 'OPS_SUPPORT', label: 'IT Operational Support', desc: 'Hardware, jaringan, printer, password' },
    { value: 'ORACLE_DEV', label: 'Oracle Database & K2', desc: 'Permohonan sistem Oracle dan K2' },
    { value: 'WEB_DEV', label: 'Web & API Developer', desc: 'Website, portal, REST API' },
    { value: 'MOBILE_DEV', label: 'Mobile Developer', desc: 'Aplikasi Android dan iOS' },
] as const;

export const roleLabel = (value: string) => ALL_ROLES.find((r) => r.value === value)?.label ?? value.replace('AGENT_', '');
export const teamLabel = (value: string) => ALL_HANDLING_TEAMS.find((t) => t.value === value)?.label ?? value;

const DEFAULT_ALLOWED = ['ADMIN', 'AGENT_ORACLE', 'AGENT_MOBILE_DEV', 'AGENT_OPERATIONAL_SUPPORT', 'AGENT', 'MANAGER'];
const DEFAULT_ASSIGNEE = ['ADMIN', 'AGENT_ORACLE', 'AGENT_WEB_DEV', 'AGENT_MOBILE_DEV'];

export interface ModuleDraft {
    name: string;
    slug: string;
    description: string;
    icon: string;
    color: string;
    isActive: boolean;
    scope: ServiceScope;
    handlingTeams: string[];
    allowedRoles: string[];
    assigneeRoles: string[];
    categories: string;
    assigneeUserIds: string[];
    autoAssignEnabled: boolean;
}

export const emptyDraft = (): ModuleDraft => ({
    name: '', slug: '', description: '', icon: 'Ticket', color: 'blue', isActive: true, scope: DEFAULT_SERVICE_SCOPE,
    handlingTeams: ['OPS_SUPPORT'], allowedRoles: [...DEFAULT_ALLOWED], assigneeRoles: [...DEFAULT_ASSIGNEE],
    categories: '', assigneeUserIds: [], autoAssignEnabled: false,
});

export const draftFromModule = (mod: TicketModule): ModuleDraft => ({
    name: mod.name, slug: mod.slug, description: mod.description || '', icon: mod.icon || 'Ticket', color: mod.color || 'blue',
    isActive: mod.isActive, scope: mod.scope ?? DEFAULT_SERVICE_SCOPE, handlingTeams: mod.handlingTeams || [],
    allowedRoles: mod.allowedRoles || [], assigneeRoles: mod.assigneeRoles || [...DEFAULT_ASSIGNEE],
    categories: (mod.categories || []).join(', '), assigneeUserIds: mod.assigneeUserIds || [], autoAssignEnabled: Boolean(mod.autoAssignEnabled),
});

export const slugify = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

export const toPayload = (draft: ModuleDraft) => ({
    ...draft,
    slug: draft.slug.toLowerCase().trim().replace(/[^a-z0-9-]/g, '-'),
    categories: draft.categories.split(',').map((c) => c.trim()).filter(Boolean),
});

export const toggleIn = (list: string[], value: string) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

/** Who can be assigned, as one short line for the table. */
export function assigneeSummary(mod: TicketModule, nameOf: (id: string) => string | undefined): string {
    if (mod.assigneeUserIds?.length) {
        const names = mod.assigneeUserIds.slice(0, 2).map((id) => nameOf(id) ?? id.slice(0, 8));
        const more = mod.assigneeUserIds.length - names.length;
        return more > 0 ? `${names.join(', ')} +${more}` : names.join(', ');
    }
    if (mod.assigneeRoles?.length) return `${mod.assigneeRoles.length} peran`;
    return 'Bawaan Ops';
}
