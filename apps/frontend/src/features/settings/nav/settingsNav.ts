import type { LucideIcon } from 'lucide-react';
import { Bell, Boxes, Clock, HardDrive, Lock, Mail, MonitorPlay, Palette, PenLine, Plug, Radio, Shield, User, Video, Zap } from 'lucide-react';

/** Every Settings page, its URL slug, label and group. Admin pages are hidden from everyone else. */

export type SettingsTabId =
    | 'profile' | 'security' | 'signature' | 'quick-replies' | 'notifications' | 'appearance'
    | 'ticket-modules' | 'sla' | 'storage' | 'ip-whitelist' | 'mail' | 'zoom' | 'tv-board' | 'desktop-webhook' | 'integration-apps';

export interface SettingsTab {
    id: SettingsTabId;
    label: string;
    icon: LucideIcon;
}

export interface SettingsGroup {
    label: string;
    adminOnly: boolean;
    tabs: SettingsTab[];
}

export const SETTINGS_GROUPS: readonly SettingsGroup[] = [
    {
        label: 'Akun saya', adminOnly: false, tabs: [
            { id: 'profile', label: 'Profil', icon: User },
            { id: 'security', label: 'Keamanan', icon: Lock },
            { id: 'signature', label: 'Tanda tangan', icon: PenLine },
        ],
    },
    { label: 'Kerja', adminOnly: false, tabs: [{ id: 'quick-replies', label: 'Balasan cepat', icon: Zap }] },
    {
        label: 'Preferensi', adminOnly: false, tabs: [
            { id: 'notifications', label: 'Notifikasi & suara', icon: Bell },
            { id: 'appearance', label: 'Tampilan', icon: Palette },
        ],
    },
    {
        label: 'Admin · Tiket', adminOnly: true, tabs: [
            { id: 'ticket-modules', label: 'Modul tiket', icon: Boxes },
            { id: 'sla', label: 'SLA', icon: Clock },
        ],
    },
    {
        label: 'Admin · Sistem', adminOnly: true, tabs: [
            { id: 'storage', label: 'Penyimpanan', icon: HardDrive },
            { id: 'ip-whitelist', label: 'IP Whitelist', icon: Shield },
            { id: 'mail', label: 'Email', icon: Mail },
        ],
    },
    {
        label: 'Admin · Integrasi', adminOnly: true, tabs: [
            { id: 'zoom', label: 'Zoom', icon: Video },
            { id: 'tv-board', label: 'TV Board', icon: MonitorPlay },
            { id: 'desktop-webhook', label: 'Desktop & Webhook', icon: Radio },
            { id: 'integration-apps', label: 'Integrasi aplikasi', icon: Plug },
        ],
    },
];

/** Old slugs that still work. `sound` now lives inside Notifikasi & suara. */
const SLUG_ALIASES: Record<string, { tab: SettingsTabId; anchor?: string }> = {
    sound: { tab: 'notifications', anchor: 'suara' },
};

export const SOUND_SECTION_ID = 'suara';

export const visibleGroups = (isAdmin: boolean): SettingsGroup[] => SETTINGS_GROUPS.filter((group) => isAdmin || !group.adminOnly);

const ALL_TABS = SETTINGS_GROUPS.flatMap((group) => group.tabs.map((tab) => ({ ...tab, adminOnly: group.adminOnly })));

export const findSettingsTab = (id: string) => ALL_TABS.find((tab) => tab.id === id);

export type SettingsRedirectReason = 'admin-only' | 'unknown';

export interface ResolvedSettingsTab {
    tab: SettingsTabId;
    /** Section to scroll to after landing, for old slugs that became a section. */
    anchor?: string;
    /** Set when the requested slug is not the tab shown, so the URL should be corrected. */
    redirect: boolean;
    /** Why the user did not get what they asked for; nothing to say for a plain alias. */
    reason?: SettingsRedirectReason;
}

/** Turns the slug in the URL into the tab to show, for this user. */
export function resolveSettingsTab(slug: string | null | undefined, isAdmin: boolean): ResolvedSettingsTab {
    if (!slug) return { tab: 'profile', redirect: false };
    const alias = SLUG_ALIASES[slug];
    if (alias) return { tab: alias.tab, anchor: alias.anchor, redirect: true };
    const tab = findSettingsTab(slug);
    if (!tab) return { tab: 'profile', redirect: true, reason: 'unknown' };
    if (tab.adminOnly && !isAdmin) return { tab: 'profile', redirect: true, reason: 'admin-only' };
    return { tab: tab.id, redirect: false };
}

export const REDIRECT_MESSAGES: Record<SettingsRedirectReason, string> = {
    'admin-only': 'Halaman pengaturan itu hanya untuk admin.',
    unknown: 'Halaman pengaturan itu tidak ditemukan.',
};
