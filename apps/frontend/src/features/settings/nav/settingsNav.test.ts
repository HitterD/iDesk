import { describe, expect, it } from 'vitest';
import { SETTINGS_GROUPS, resolveSettingsTab, visibleGroups } from './settingsNav';

describe('resolveSettingsTab', () => {
    it('opens Profil when no tab is given', () => {
        expect(resolveSettingsTab(undefined, false)).toEqual({ tab: 'profile', redirect: false });
    });

    it('keeps a normal tab as is', () => {
        expect(resolveSettingsTab('security', false)).toEqual({ tab: 'security', redirect: false });
        expect(resolveSettingsTab('sla', true)).toEqual({ tab: 'sla', redirect: false });
    });

    it('sends the old sound link to the sound section of Notifikasi & suara', () => {
        expect(resolveSettingsTab('sound', false)).toEqual({ tab: 'notifications', anchor: 'suara', redirect: true });
    });

    it('sends a non-admin away from an admin tab, with a reason', () => {
        expect(resolveSettingsTab('sla', false)).toEqual({ tab: 'profile', redirect: true, reason: 'admin-only' });
    });

    it('sends an unknown tab to Profil, with a reason', () => {
        expect(resolveSettingsTab('nope', true)).toEqual({ tab: 'profile', redirect: true, reason: 'unknown' });
    });
});

describe('settings groups', () => {
    it('shows only personal groups to non-admins', () => {
        expect(visibleGroups(false).every((group) => !group.adminOnly)).toBe(true);
        expect(visibleGroups(true)).toHaveLength(SETTINGS_GROUPS.length);
    });

    it('has one entry per tab id', () => {
        const ids = SETTINGS_GROUPS.flatMap((group) => group.tabs.map((tab) => tab.id));
        expect(new Set(ids).size).toBe(ids.length);
    });
});
