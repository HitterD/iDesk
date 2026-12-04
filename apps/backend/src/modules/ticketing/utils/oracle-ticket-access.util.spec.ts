import { HandlingTeam, TicketType } from '../entities/ticket.entity';
import { isWebDevCategory, resolveInitialHandlingTeam } from './oracle-ticket-access.util';

describe('oracle-ticket-access.util E-Form guard', () => {
    it('routes E-Form/Website tickets to OPS_SUPPORT instead of WEB_DEV', () => {
        expect(isWebDevCategory('E-Form/Website', TicketType.EFORM_REQUEST)).toBe(false);
        expect(resolveInitialHandlingTeam('E-Form/Website', TicketType.EFORM_REQUEST)).toBe(HandlingTeam.OPS_SUPPORT);
    });

    it('still routes regular Website tickets to WEB_DEV', () => {
        expect(isWebDevCategory('Website', TicketType.SERVICE)).toBe(true);
        expect(resolveInitialHandlingTeam('Website', TicketType.SERVICE)).toBe(HandlingTeam.WEB_DEV);
    });
});
