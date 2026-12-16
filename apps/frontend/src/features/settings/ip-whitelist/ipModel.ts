export type IpType = 'SINGLE' | 'RANGE' | 'CIDR';
export type IpScope = 'GLOBAL' | 'ADMIN_ONLY' | 'API';

export interface IpWhitelistEntry {
    id: string;
    name: string;
    ipAddress: string;
    type: IpType;
    scope: IpScope;
    description?: string;
    isActive: boolean;
    hitCount: number;
    lastHitAt?: string;
    expiresAt?: string;
}

export interface IpDraft { name: string; ipAddress: string; type: IpType; scope: IpScope; description: string; isActive: boolean; expiresAt: string }

export const TYPE_OPTIONS: { value: IpType; label: string; example: string }[] = [
    { value: 'SINGLE', label: 'Satu IP', example: '192.168.1.100' },
    { value: 'RANGE', label: 'Rentang', example: '192.168.1.1-192.168.1.255' },
    { value: 'CIDR', label: 'CIDR', example: '192.168.1.0/24' },
];

export const SCOPE_OPTIONS: { value: IpScope; label: string; desc: string }[] = [
    { value: 'GLOBAL', label: 'Semua', desc: 'Berlaku untuk semua akses agent dan admin.' },
    { value: 'ADMIN_ONLY', label: 'Admin saja', desc: 'Hanya membatasi akses admin.' },
    { value: 'API', label: 'API', desc: 'Hanya untuk akses lewat API.' },
];

export const typeOf = (t: IpType) => TYPE_OPTIONS.find((o) => o.value === t)!;
export const scopeLabel = (s: IpScope) => SCOPE_OPTIONS.find((o) => o.value === s)?.label ?? s;

export const EMPTY_IP: IpDraft = { name: '', ipAddress: '', type: 'SINGLE', scope: 'GLOBAL', description: '', isActive: true, expiresAt: '' };

export const draftFromEntry = (e: IpWhitelistEntry): IpDraft => ({
    name: e.name, ipAddress: e.ipAddress, type: e.type, scope: e.scope, description: e.description || '',
    isActive: e.isActive, expiresAt: e.expiresAt ? e.expiresAt.split('T')[0] : '',
});

export const isExpired = (e: IpWhitelistEntry) => Boolean(e.expiresAt && new Date(e.expiresAt).getTime() < Date.now());
