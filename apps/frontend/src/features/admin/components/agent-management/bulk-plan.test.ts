import { describe, expect, it } from 'vitest';
import type { PermissionPreset } from '@/hooks/usePermissions';
import type { Site, User } from '@/types/admin.types';
import { planBulk, presetsForUsers, type BulkAction, type BulkChange } from './bulk-plan';

const preset = (id: string, name: string, targetRole: PermissionPreset['targetRole']): PermissionPreset =>
    ({ id, name, targetRole, pageAccess: {}, permissions: {}, isDefault: false, sortOrder: 0 });
const PRESETS = [preset('p-user', 'User', 'USER'), preset('p-agent', 'Agent', 'AGENT'), preset('p-manager', 'Manager', 'MANAGER')];
const SITE: Site = { id: 's-1', code: 'AAA', name: 'Contoh A' };
const person = (over: Partial<User>): User => ({ id: 'u', fullName: 'CONTOH', email: 'c@x.test', role: 'USER', createdAt: '2026-01-01', isActive: true, ...over });

const me = person({ id: 'me', fullName: 'AKU', role: 'ADMIN' });
const user = person({ id: 'user', appliedPresetId: 'p-user' });
const agent = person({ id: 'agent', role: 'AGENT', site: SITE });
const off = person({ id: 'off', isActive: false });
const ALL = [me, user, agent, off];

const plan = (action: BulkAction, change: BulkChange | null) => {
    const { change: rows, skip } = planBulk(ALL, action, change, { currentUserId: 'me', presets: PRESETS });
    return { change: rows.map((u) => u.id), skip: Object.fromEntries(skip.map(({ user: u, reason }) => [u.id, reason])) };
};

describe('planBulk', () => {
    it('never changes the role of, deactivates or deletes your own account', () => {
        for (const change of [{ action: 'role', role: 'AGENT' }, { action: 'deactivate' }, { action: 'delete' }] as const) {
            expect(plan(change.action, change).skip.me).toBe('Akunmu sendiri');
        }
        expect(plan('site', { action: 'site', site: SITE }).change).toContain('me');
    });

    it('skips accounts that already have the picked value, and says so', () => {
        expect(plan('role', { action: 'role', role: 'AGENT' })).toEqual({ change: ['user', 'off'], skip: { me: 'Akunmu sendiri', agent: 'Sudah Agent' } });
        expect(plan('site', { action: 'site', site: SITE }).skip).toEqual({ agent: 'Sudah di AAA' });
        expect(plan('deactivate', { action: 'deactivate' }).skip).toEqual({ me: 'Akunmu sendiri', off: 'Sudah nonaktif' });
        expect(plan('activate', { action: 'activate' }).change).toEqual(['off']);
    });

    it('applies a preset only to the roles it is made for', () => {
        expect(plan('preset', { action: 'preset', preset: PRESETS[1] })).toEqual({
            change: ['agent'],
            skip: { me: 'Bukan untuk role Admin', user: 'Bukan untuk role User', off: 'Bukan untuk role User' },
        });
        expect(plan('preset', { action: 'preset', preset: PRESETS[0] }).skip.user).toBe('Sudah memakai preset ini');
    });

    it('lists everyone while nothing is picked yet', () => {
        expect(plan('preset', null).change).toHaveLength(ALL.length);
    });
});

it('offers presets that fit at least one of the selected users', () => {
    expect(presetsForUsers([user, agent], PRESETS).map((p) => p.id)).toEqual(['p-user', 'p-agent']);
});
