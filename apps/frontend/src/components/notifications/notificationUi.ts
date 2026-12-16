import { NotificationCategory } from './types/notification.types';

/** Category hue + contextual action label (no purple, per DESIGN.md). */
export const CATEGORY_UI: Readonly<Record<NotificationCategory, { hue: string; action: string }>> = {
    [NotificationCategory.CATEGORY_TICKET]: { hue: 'var(--dash-blue)', action: 'Buka Tiket' },
    [NotificationCategory.CATEGORY_HARDWARE]: { hue: 'var(--dash-orange)', action: 'Tinjau Request' },
    [NotificationCategory.CATEGORY_RENEWAL]: { hue: 'var(--dash-brown)', action: 'Cek Kontrak' },
    [NotificationCategory.CATEGORY_ZOOM]: { hue: 'var(--dash-teal)', action: 'Buka Zoom' },
    [NotificationCategory.CATEGORY_EFORM]: { hue: 'var(--res-mint, #00a88f)', action: 'Tinjau E-Form' },
};
export const FALLBACK_UI = { hue: 'var(--dash-gray)', action: 'Buka' };
