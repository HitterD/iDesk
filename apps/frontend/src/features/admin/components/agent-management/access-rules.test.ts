import { describe, expect, it } from 'vitest';
import type { PermissionPreset } from '@/hooks/usePermissions';
import { DEFAULT_PRESET_NAME, defaultPresetFor, pageChanges, pagesOf, presetsForRole } from './access-rules';
import { ROLE_ORDER } from './agent-types';
import { ROLE_MENU } from './RolePicker';

const preset = (name: string, targetRole: PermissionPreset['targetRole'], pageAccess: Record<string, boolean> = {}): PermissionPreset =>
    ({ id: name, name, targetRole, pageAccess, permissions: {}, isDefault: false, sortOrder: 0 });

const PRESETS = [
    preset('User', 'USER'), preset('Agent', 'AGENT'), preset('Agent Oracle', 'AGENT'), preset('Manager', 'MANAGER'),
    preset('Admin HC', 'MANAGER'), preset('Admin Procurement', 'MANAGER'), preset('Admin', 'ADMIN'),
];
const names = (role: string) => presetsForRole(role, PRESETS).map((p) => p.name);

describe('presetsForRole', () => {
    it.each([
        ['USER', ['User']],
        ['AGENT_WEB_DEV', ['Agent', 'Agent Oracle']],
        ['MANAGER', ['Manager']],
        ['HC_ADMIN', ['Admin HC']],
        ['PROCUREMENT_ADMIN', ['Admin Procurement']],
        ['ADMIN', ['Admin']],
    ])('%s gets only its own presets', (role, expected) => expect(names(role)).toEqual(expected));

    it('gives everything while no role is chosen, and nothing before the presets are loaded', () => {
        expect(names('')).toHaveLength(PRESETS.length);
        expect(presetsForRole('USER', undefined)).toEqual([]);
    });
});

it('every role has a default preset name and a place in the menu', () => {
    expect(Object.keys(DEFAULT_PRESET_NAME).sort()).toEqual([...ROLE_ORDER].sort());
    expect(ROLE_MENU.flatMap(({ roles }) => roles).sort()).toEqual([...ROLE_ORDER].sort());
    expect(defaultPresetFor('AGENT_ADMIN', PRESETS)?.name).toBe('Agent');
});

it('lists the pages that open and close between two presets', () => {
    const user = preset('User', 'USER', { my_dashboard: true, tickets: true });
    const agent = preset('Agent', 'AGENT', { dashboard: true, tickets: true, my_dashboard: false });
    expect(pageChanges(user, agent)).toEqual({ opens: ['Dashboard'], closes: ['Dashboard Saya'] });
    expect(pagesOf(undefined)).toEqual([]);
});
