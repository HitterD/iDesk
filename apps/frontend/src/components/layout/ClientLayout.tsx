import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Ticket, BookOpen, Settings, Video, PenLine, Star, BarChart3, Award } from 'lucide-react';
import { motion } from 'framer-motion';
import { useAuth, performLogout } from '../../stores/useAuth';
import { FeatureErrorBoundary } from '../ui/FeatureErrorBoundary';
import { UserGuidebookModal } from '@/features/client/components/UserGuidebookModal';
import { useMyPermissions } from '@/hooks/usePermissions';
import { useApprovals } from '@/features/client/pages/ApprovalsPage';
import { ClientTopbar, type ClientNavItem } from './ClientTopbar';
import { ClientBottomNav } from './ClientBottomNav';
import { CLIENT_ROUTES } from '@/config/routes';
import { ChristmasSheetCap, ChristmasSnow } from '@/features/seasonal/ChristmasDecor';
import { InAppNotificationToast } from '@/components/notifications/InAppNotificationToast';
import { CsiStartupPopup } from '@/features/csi/components/CsiStartupPopup';
import { useCsiActive, useCsiMyResults } from '@/features/csi/hooks/useCsi';
import { useCsiOwnerReportAccess } from '@/features/csi/hooks/useCsiHc';
import { CSI_PATHS } from '@/features/csi/lib/useCsiBasePath';

const CLIENT_HOME_PATH = CLIENT_ROUTES.MY_TICKETS;
const CLIENT_PROFILE_PATH = CLIENT_ROUTES.PROFILE;

// All possible nav items — items with pageKey are filtered by preset pageAccess
const ALL_NAV_ITEMS: ClientNavItem[] = [
    { path: CLIENT_HOME_PATH, label: 'My Tickets', shortLabel: 'Tiket Saya', icon: Ticket, tone: 'blue' },
    { path: '/client/zoom-calendar', label: 'Zoom Calendar', shortLabel: 'Zoom', icon: Video, tone: 'sky', pageKey: 'zoom_calendar' },
    { path: '/client/kb', label: 'Help Center', shortLabel: 'Bantuan', icon: BookOpen, tone: 'brown', pageKey: 'knowledge_base' },
    { path: CLIENT_PROFILE_PATH, label: 'Profile', shortLabel: 'Akun', icon: Settings, tone: 'gray' },
];
/** Shown only while the requester has at least one active survey (hidden while loading or on error). */
const CSI_NAV_ITEM: ClientNavItem = { path: CSI_PATHS.client, label: 'Survei CSI', shortLabel: 'Survei CSI', icon: Star, tone: 'teal' };
const CSI_MY_RESULTS_NAV_ITEM: ClientNavItem = { path: `${CSI_PATHS.client}/hasil-saya`, label: 'Hasil Penilaian Saya', shortLabel: 'Hasil CSI', icon: Award, tone: 'teal' };
const CSI_REPORT_NAV_ITEM: ClientNavItem = { path: `${CSI_PATHS.client}/report`, label: 'Report CSI Layanan', shortLabel: 'Report CSI', icon: BarChart3, tone: 'teal' };

/** Shown only while at least one request waits for this person's signature (manager or GM of a Hardware / E-Form ticket). */
const APPROVALS_NAV_ITEM: ClientNavItem = { path: '/client/approvals', label: 'Persetujuan', shortLabel: 'Persetujuan', icon: PenLine, tone: 'orange' };

const ENTRANCE_EASE = [0.16, 1, 0.3, 1] as const;

export const ClientLayout: React.FC = () => {
    const location = useLocation();
    const navigate = useNavigate();
    const { user, justLoggedIn, setJustLoggedIn } = useAuth();
    const { data: myPermissions } = useMyPermissions();
    const { data: activeSurveys } = useCsiActive();
    const { data: myResults } = useCsiMyResults();
    const hasOwnerReport = useCsiOwnerReportAccess();
    const { data: approvals } = useApprovals();
    const waitingApprovals = approvals?.length ?? 0;

    useEffect(() => {
        if (justLoggedIn) {
            const timer = setTimeout(() => {
                setJustLoggedIn(false);
            }, 800);
            return () => clearTimeout(timer);
        }
    }, [justLoggedIn, setJustLoggedIn]);

    // The scroll container outlives routes: start every page at the top, instantly (not scroll-smooth).
    const shellRef = useRef<HTMLDivElement>(null);
    const scrollRef = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        window.scrollTo?.({ top: 0, left: 0, behavior: 'instant' });
        if (shellRef.current) shellRef.current.scrollTop = 0;
    }, [location.pathname, location.search]);
    useLayoutEffect(() => {
        scrollRef.current?.scrollTo?.({ top: 0, behavior: 'instant' });
    }, [location.pathname]);

    const handleLogout = async () => {
        await performLogout();
        navigate('/login', { replace: true });
    };

    // Filter nav items by pageAccess:
    // - Items without pageKey are always visible (core features)
    // - Items with pageKey: show only if pageAccess[key] === true
    //   If pageAccess not yet loaded, show all (avoids flash of missing items)
    const permittedItems = ALL_NAV_ITEMS.filter(item => {
        if (!item.pageKey) return true; // Always visible
        if (!myPermissions?.pageAccess) return true; // Still loading — show all temporarily
        return myPermissions.pageAccess[item.pageKey] === true;
    });
    // The survey tab sits before Profile so the bottom nav keeps Profile as its last tab.
    const pendingSurveyCount = activeSurveys?.filter((survey) => !survey.submitted).length ?? 0;
    const csiTab: ClientNavItem = pendingSurveyCount > 0 ? { ...CSI_NAV_ITEM, badge: pendingSurveyCount } : CSI_NAV_ITEM;
    const csiNavItem = activeSurveys?.length
        ? csiTab
        : myResults?.length
            ? CSI_MY_RESULTS_NAV_ITEM
            : hasOwnerReport
                ? CSI_REPORT_NAV_ITEM
                : null;
    // Persetujuan sits right after My Tickets, with how many are waiting; nothing waits, nothing shows.
    const withApprovals = waitingApprovals > 0
        ? [permittedItems[0], { ...APPROVALS_NAV_ITEM, badge: waitingApprovals }, ...permittedItems.slice(1)]
        : permittedItems;
    const navItems = csiNavItem
        ? [...withApprovals.filter(item => item.path !== CLIENT_PROFILE_PATH), csiNavItem,
            ...withApprovals.filter(item => item.path === CLIENT_PROFILE_PATH)]
        : withApprovals;
    // The bottom nav only fits a few sections, so a pending survey leads there; the topbar order is unchanged.
    const hasPendingSurvey = pendingSurveyCount > 0;
    const bottomNavItems = hasPendingSurvey
        ? [csiTab, ...navItems.filter(item => item !== csiTab)]
        : navItems;

    const isActive = (item: ClientNavItem) =>
        item.exact
            ? location.pathname === item.path
            : location.pathname === item.path || location.pathname.startsWith(item.path + '/');

    const isTicketDetailPage = location.pathname.startsWith('/client/tickets/');

    const content = (
        <FeatureErrorBoundary featureName="Client Portal">
            <Outlet />
        </FeatureErrorBoundary>
    );

    return (
        <div ref={shellRef} className="idesk-shell h-dvh flex flex-col overflow-clip font-sans selection:bg-primary/30 transition-colors duration-300 print:h-auto print:overflow-visible print:block">
            {/* Skip Link for Accessibility */}
            <a
                href="#main-content"
                className="skip-link focus:top-4 focus:left-4 rounded-lg"
            >
                Skip to main content
            </a>

            {/* Guidebook Onboarding Modal for USER role */}
            <UserGuidebookModal />

            {/* Initial CSI Survey prompt while an active survey is still unfilled */}
            <CsiStartupPopup />

            {/* Live notification toasts (requesters get them too, not just the bell badge) */}
            <div className="print:hidden">
                <InAppNotificationToast />
            </div>

            {/* Sapphire top band: brand, navigation segment, utilities, create CTA, account menu */}
            <motion.div
                initial={justLoggedIn ? { y: -16, opacity: 0 } : false}
                animate={{ y: 0, opacity: 1 }}
                transition={{ duration: 0.35, ease: ENTRANCE_EASE }}
                className="relative z-50 shrink-0 print:hidden"
            >
                <ClientTopbar
                    navItems={navItems}
                    isActive={isActive}
                    homePath={CLIENT_HOME_PATH}
                    createPath={CLIENT_ROUTES.CREATE_TICKET}
                    profilePath={CLIENT_PROFILE_PATH}
                    user={user}
                    onLogout={handleLogout}
                />
            </motion.div>

            <ChristmasSheetCap />
            <ChristmasSnow />

            {/* Content on the rounded sheet */}
            <div className="idesk-sheet portal-sheet flex-1 min-h-0 flex flex-col overflow-clip print:block print:overflow-visible">
                {isTicketDetailPage ? (
                    <main id="main-content" className="flex-1 min-h-0 overflow-hidden flex flex-col">
                        <motion.div
                            initial={justLoggedIn ? { opacity: 0, y: 16, scale: 0.98 } : false}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            transition={{ duration: 0.4, ease: ENTRANCE_EASE, delay: 0.08 }}
                            className="w-full h-full flex flex-col overflow-hidden"
                        >
                            {content}
                        </motion.div>
                    </main>
                ) : (
                    <div ref={scrollRef} id="main-scroll-container" className="flex-1 min-h-0 overflow-y-auto overflow-x-clip scroll-smooth scrollbar-custom flex flex-col print:h-auto print:overflow-visible print:p-0 print:m-0 print:block">
                        <main id="main-content" className="flex-1 w-full max-w-[1400px] xl:max-w-[1700px] 2xl:max-w-[1900px] mx-auto px-3.5 [--flow-gutter:0.875rem] sm:px-6 lg:px-8 xl:px-10 2xl:px-12 pt-5 pb-28 lg:pt-7 lg:pb-8 print:p-0 print:m-0 print:max-w-none print:w-full print:block">
                            <motion.div
                                initial={justLoggedIn ? { opacity: 0, y: 16, scale: 0.98 } : false}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                transition={{ duration: 0.4, ease: ENTRANCE_EASE, delay: 0.08 }}
                                className="w-full print:w-full print:block"
                            >
                                {/* Keyed so the content fades and rises on every route change (CSS, token-timed). */}
                                <div key={location.pathname} className="idesk-page-enter print:animate-none">
                                    {content}
                                </div>
                            </motion.div>
                        </main>

                    </div>
                )}
            </div>

            {/* Mobile bottom navigation; ticket detail keeps the full height for its chat */}
            {!isTicketDetailPage && (
                <ClientBottomNav
                    navItems={bottomNavItems}
                    isActive={isActive}
                    createPath={CLIENT_ROUTES.CREATE_TICKET}
                    profilePath={CLIENT_PROFILE_PATH}
                />
            )}
        </div>
    );
};

export default ClientLayout;
