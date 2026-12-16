import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import * as Tabs from '@radix-ui/react-tabs';
import { Loader2, Settings } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { SetHead } from '../components/SettingsParts';
import { useUnsavedRegistry } from '../components/SettingsUnsaved';
import { ResHead } from '@/components/resources/ResourceParts';
import { ConfirmDialog } from '@/features/admin/components/ConfirmDialog';
import '@/components/management/management.css';
import { useAuth } from '../../../stores/useAuth';
import { ProfileSettingsForm, type ProfileUser } from '../components/ProfileSettingsForm';
import { SecuritySettingsForm } from '../components/SecuritySettingsForm';
import { NotificationSettings } from '../components/NotificationSettings';
import { MySignatureSettings } from '../components/MySignatureSettings';
import { CannedResponsesManager } from '../../../components/ui/CannedResponses';
import { useTheme } from '../../../components/theme-provider';
import { REDIRECT_MESSAGES, SOUND_SECTION_ID, resolveSettingsTab, visibleGroups, type SettingsTabId } from '../nav/settingsNav';

const SlaSettingsTab = lazy(() => import('../../admin/pages/BentoSlaSettingsPage').then(m => ({ default: m.BentoSlaSettingsPage })));
const TicketModulesSettingsTab = lazy(() => import('./TicketModulesSettingsTab').then(m => ({ default: m.TicketModulesSettingsTab })));
const StorageSettingsTab = lazy(() => import('./StorageSettingsPage').then(m => ({ default: m.StorageSettingsPage })));
const IpWhitelistSettingsTab = lazy(() => import('./IpWhitelistSettings').then(m => ({ default: m.IpWhitelistSettings })));
const ZoomSettingsTab = lazy(() => import('../../zoom-booking/pages/ZoomSettingsPage').then(m => ({ default: m.ZoomSettingsPage })));
const SoundSettingsTab = lazy(() => import('./SoundSettingsPage').then(m => ({ default: m.SoundSettingsPage })));
const TvBoardSettingsTab = lazy(() => import('../components/TvBoardSettings').then(m => ({ default: m.TvBoardSettings })));
const MailSettingsTab = lazy(() => import('./MailSettingsPage').then(m => ({ default: m.MailSettingsPage })));
const WebhookIntegrationHubTab = lazy(() => import('../components/WebhookIntegrationHub'));
const IntegrationAppsTab = lazy(() => import('../integration-apps/IntegrationAppsTab'));

const TabFallback: React.FC = () => (
    <div className="flex items-center justify-center h-64" role="status" aria-live="polite">
        <Loader2 className="w-5 h-5 animate-spin text-[hsl(var(--idesk-sapphire))]" aria-hidden="true" />
        <span className="ml-2 text-sm text-[var(--td-text-3)]">Memuat…</span>
    </div>
);

/** Scrolls to the section named in the URL hash once its (lazy) content has mounted. */
const ScrollToHash: React.FC<{ id: string }> = ({ id }) => {
    const { hash } = useLocation();
    useEffect(() => {
        if (hash === `#${id}`) document.getElementById(id)?.scrollIntoView({ block: 'start' });
    }, [hash, id]);
    return null;
};

const THEMES = [
    ['light', 'Terang', 'Bersih dan cerah untuk siang hari'],
    ['dark', 'Gelap', 'Kontras tinggi, nyaman di malam hari'],
] as const;

const AppearanceSettings: React.FC = () => {
    const { theme, setTheme } = useTheme();
    return (
        <>
            <SetHead title="Tampilan" sub="Pilih tema yang nyaman untuk mata Anda. Tersimpan otomatis." />
            <div className="mg-theme-cards set-narrow">
                {THEMES.map(([value, name, sub]) => (
                    <button key={value} type="button" onClick={() => setTheme(value)} aria-pressed={theme === value}
                        className={cn('mg-theme-card', value === 'dark' && 'is-dark', theme === value && 'is-on')}>
                        <span className="mg-pv" aria-hidden="true" />
                        <span><b>{name}</b><small>{sub}</small></span>
                    </button>
                ))}
            </div>
        </>
    );
};

const lazyPanel = (node: React.ReactNode) => <Suspense fallback={<TabFallback />}>{node}</Suspense>;

const renderPanel = (tab: SettingsTabId, user: ProfileUser | null): React.ReactNode => {
    switch (tab) {
        case 'profile': return <ProfileSettingsForm user={user} />;
        case 'security': return <SecuritySettingsForm />;
        case 'signature': return <MySignatureSettings />;
        case 'quick-replies': return <CannedResponsesManager />;
        case 'notifications': return (
            <>
                <NotificationSettings />
                <section id={SOUND_SECTION_ID} className="set-panel-section" aria-label="Suara">
                    {lazyPanel(<><SoundSettingsTab /><ScrollToHash id={SOUND_SECTION_ID} /></>)}
                </section>
            </>
        );
        case 'appearance': return <AppearanceSettings />;
        case 'ticket-modules': return lazyPanel(<TicketModulesSettingsTab />);
        case 'sla': return lazyPanel(<SlaSettingsTab />);
        case 'storage': return lazyPanel(<StorageSettingsTab />);
        case 'ip-whitelist': return lazyPanel(<IpWhitelistSettingsTab />);
        case 'mail': return lazyPanel(<MailSettingsTab />);
        case 'zoom': return lazyPanel(<ZoomSettingsTab />);
        case 'tv-board': return lazyPanel(<TvBoardSettingsTab />);
        case 'desktop-webhook': return lazyPanel(<WebhookIntegrationHubTab />);
        case 'integration-apps': return lazyPanel(<IntegrationAppsTab />);
    }
};

export const BentoSettingsPage: React.FC = () => {
    const { user } = useAuth();
    const isAdmin = user?.role === 'ADMIN';
    const { tab: pathTab } = useParams<{ tab?: string }>();
    const [searchParams] = useSearchParams();
    const navigate = useNavigate();
    const unsaved = useUnsavedRegistry();
    const [pendingTab, setPendingTab] = useState<string | null>(null);

    const resolved = useMemo(() => resolveSettingsTab(pathTab || searchParams.get('tab'), isAdmin), [pathTab, searchParams, isAdmin]);
    const currentTab = resolved.tab;
    const groups = visibleGroups(isAdmin);

    // Fix the URL for old, unknown or forbidden tabs. Waits for the user so an admin is never bounced while loading.
    useEffect(() => {
        if (!user || !resolved.redirect) return;
        navigate(`/settings/${resolved.tab}${resolved.anchor ? `#${resolved.anchor}` : ''}`, { replace: true });
        if (resolved.reason) toast.info(REDIRECT_MESSAGES[resolved.reason], { id: 'settings-redirect' });
    }, [user, resolved, navigate]);

    const goTo = (tab: string) => navigate(`/settings/${tab}`, { replace: true });
    const handleTabChange = (tab: string) => {
        if (tab === currentTab) return;
        if (unsaved.hasUnsaved) { setPendingTab(tab); return; }
        goTo(tab);
    };
    const discardAndGo = () => {
        if (pendingTab) { unsaved.clearAll(); goTo(pendingTab); }
        setPendingTab(null);
    };

    return (
        <div className="res-page mg-page settings-page">
            <ResHead icon={Settings} tone="slate" title="Pengaturan" description="Kelola akun, preferensi, dan konfigurasi sistem" />
            <Tabs.Root value={currentTab} onValueChange={handleTabChange} className="settings-layout">
                <nav className="settings-nav" aria-label="Menu pengaturan">
                    <label className="settings-nav-select">
                        <span className="sr-only">Pilih pengaturan</span>
                        <select className="mg-input" value={currentTab} onChange={(e) => handleTabChange(e.target.value)} aria-label="Pilih pengaturan">
                            {groups.map((group) => (
                                <optgroup key={group.label} label={group.label}>
                                    {group.tabs.map((tab) => <option key={tab.id} value={tab.id}>{tab.label}</option>)}
                                </optgroup>
                            ))}
                        </select>
                    </label>
                    {groups.map((group) => (
                        <div key={group.label} className="settings-nav-group">
                            <h3 className="settings-group">{group.label}</h3>
                            <Tabs.List className="flex flex-col w-full gap-1" aria-label={group.label}>
                                {group.tabs.map((tab) => (
                                    <Tabs.Trigger key={tab.id} value={tab.id} className="settings-tab">
                                        <span className="settings-tab-icon" aria-hidden="true"><tab.icon className="h-4 w-4" /></span>
                                        {tab.label}
                                    </Tabs.Trigger>
                                ))}
                            </Tabs.List>
                        </div>
                    ))}
                </nav>

                <div className="settings-content dash-panel">
                    <unsaved.Provider>
                        <Tabs.Content value={currentTab} className="settings-tab-panel">
                            <div className="set-panel">{renderPanel(currentTab, user)}</div>
                        </Tabs.Content>
                    </unsaved.Provider>
                </div>
            </Tabs.Root>

            <ConfirmDialog
                isOpen={pendingTab !== null}
                onClose={() => setPendingTab(null)}
                onConfirm={discardAndGo}
                title="Buang perubahan?"
                message="Ada perubahan di halaman ini yang belum disimpan. Kalau pindah sekarang, perubahan itu hilang."
                confirmText="Buang dan pindah"
                cancelText="Tetap di sini"
                variant="warning"
            />
        </div>
    );
};
