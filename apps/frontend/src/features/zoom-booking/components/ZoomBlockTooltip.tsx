import type { CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import type { ZoomAccount } from '../types';
import { formatZoomAccountName } from '../utils';
import { formatClock, type MatrixBooking } from '../utils/scheduleMatrix';

export const FALLBACK_ACCOUNT_COLOR = '#8E8E93';

export interface BlockTip {
    booking: MatrixBooking;
    account: ZoomAccount;
    rect: DOMRect;
}

const HALF_WIDTH = 120;
const EDGE = 8;
/** Below this distance from the top of the screen the card opens under the block. */
const FLIP_BELOW = 96;

/** Instant card over a hovered block: time range, title, account and who booked it. */
export function ZoomBlockTooltip({ tip }: { tip: BlockTip | null }) {
    if (!tip) return null;
    const { booking, account, rect } = tip;
    const left = Math.min(Math.max(rect.left + rect.width / 2, HALF_WIDTH + EDGE), globalThis.innerWidth - HALF_WIDTH - EDGE);
    const below = rect.top < FLIP_BELOW;
    const style: CSSProperties = {
        left,
        top: below ? rect.bottom + EDGE : rect.top - EDGE,
        ['--c' as string]: account.colorHex || FALLBACK_ACCOUNT_COLOR,
    };
    return createPortal(
        <div className={cn('zsm-tip', below && 'is-below')} style={style} role="tooltip">
            <b>{formatClock(booking.start)}–{formatClock(booking.end)}</b>
            <span className="zsm-tip-title">{booking.title}</span>
            <small><i aria-hidden="true" />{formatZoomAccountName(account.name)} · {booking.isMine ? 'Milik Anda' : booking.bookedBy}</small>
        </div>,
        document.body,
    );
}
