import { isRetiredCategory, newTicketCategory } from './retired-category.util';

describe('retired ticket categories', () => {
    it.each(['General Inquiry', 'General inquiry', ' BILLING '])('files %p as GENERAL', (category) => {
        expect(isRetiredCategory(category)).toBe(true);
        expect(newTicketCategory(category)).toBe('GENERAL');
    });

    it.each(['GENERAL', 'HARDWARE_INSTALLATION', 'Technical Issue', 'Billing System'])('keeps %p', (category) => {
        expect(isRetiredCategory(category)).toBe(false);
        expect(newTicketCategory(category)).toBe(category);
    });

    it('defaults to GENERAL without a category', () => {
        expect(newTicketCategory(undefined)).toBe('GENERAL');
        expect(newTicketCategory('')).toBe('GENERAL');
    });
});
