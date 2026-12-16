import { Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { NotificationPopover } from '../notifications/NotificationPopover';
import { ActionCommandCenter } from '../notifications/ActionCommandCenter';
import { ThemeToggle } from '../ui/ThemeToggle';
import { useAuth } from '@/stores/useAuth';
import { CREATE_TICKET_LABEL, getCreateTicketPath } from './createTicketAction';
import { TopbarGreeting } from './TopbarStatus';
import { ChristmasSanta } from '@/features/seasonal/ChristmasDecor';
import { HeaderSearch } from './search/HeaderSearch';

export const BentoTopbar = () => {
    const { user } = useAuth();

    return (
        // Three columns: equal flexible sides keep the search centred; the actions column never
        // shrinks below its content, so on narrow desktops the search shifts left instead of overlapping.
        <header className="idesk-topbar idesk-topbar-agent h-14 pl-3 pr-3.5 bg-transparent">
            <ChristmasSanta variant="topbar" startSelector=".topbar-greeting > :last-child" endSelector=".xm-hang-wrap.is-agent" />
            <TopbarGreeting />
            <HeaderSearch />

            <div className="idesk-topbar-right">
                <div className="idesk-topbar-actions flex items-center gap-1.5">
                    <Link to={getCreateTicketPath(user?.role)} className="idesk-cta mr-1.5">
                        <Plus aria-hidden="true" />
                        <span>{CREATE_TICKET_LABEL}</span>
                    </Link>
                    <ThemeToggle className="!bg-transparent hover:!bg-white/10 !text-white" />
                    <ActionCommandCenter />
                    <NotificationPopover />
                </div>
            </div>
        </header>
    );
};
