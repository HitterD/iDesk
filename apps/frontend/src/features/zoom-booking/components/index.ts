// ── Core components ──────────────────────────────────────────────────────────
export { ZoomCalendar } from './ZoomCalendar';
export { ZoomErrorBoundary } from './ZoomErrorBoundary';
export * from './ZoomCalendar';
export * from './CancelBookingModal';
export * from './BlockedDatesPicker';
export * from './ZoomAuditLogsViewer';
export * from './BookingTooltip';
export { ZoomAuditLogsViewer } from './ZoomAuditLogsViewer';

// ── New calendar shell components ────────────────────────────────────────────
export { ZoomCalendarHeader } from './ZoomCalendarHeader';
export { ZoomCalendarShell } from './ZoomCalendarShell';
export { ZoomBookingPanel } from './ZoomBookingPanel';
export { SendReminderModal } from './SendReminderModal';

// ── New view components ──────────────────────────────────────────────────────
export { ZoomMyBookingsView } from './ZoomMyBookingsView';
export { ZoomDayTimeline } from './ZoomDayTimeline';
export { ZoomDateStrip } from './ZoomDateStrip';
export { ZoomOccupancyGrid } from './ZoomOccupancyGrid';
export { ZoomFreeAccountsPanel } from './ZoomFreeAccountsPanel';
export { ZoomClientMonthCalendar } from './ZoomClientMonthCalendar';

// ── New panel form/view components ───────────────────────────────────────────
export { ZoomBookingForm } from './ZoomBookingForm';
export { ZoomBookingDetailView } from './ZoomBookingDetailView';
export { ZoomRescheduleView } from './ZoomRescheduleView';
export { SimpleRecurringField } from './SimpleRecurringField';
export { SimpleBookingForm } from './SimpleBookingForm';
export { ZoomEndTimeSelect, type EndTimeOption } from './ZoomEndTimeSelect';
export { ZoomParticipantPicker, type ZoomParticipantPickerProps } from './ZoomParticipantPicker';

// ── Skeletons ────────────────────────────────────────────────────────────────
export {
    ZoomCalendarSkeleton,
    ZoomMatrixSkeleton,
    ZoomSettingsSkeleton,
    ZoomBookingsTableSkeleton,
} from './ZoomSkeletons';

// ── @deprecated — retained for backwards compatibility, not removed ───────────
// BookingModal: replaced by ZoomBookingForm inside ZoomBookingPanel
export { BookingModal } from './BookingModal';
// BookingDetailsModal: replaced by ZoomBookingDetailView inside ZoomBookingPanel
export { BookingDetailsModal } from './BookingDetailsModal';
// RescheduleModal: replaced by ZoomRescheduleView inside ZoomBookingPanel
export { RescheduleModal } from './RescheduleModal';
// ZoomCalendarGrid: still used by ZoomCalendar
export { ZoomCalendarGrid } from './ZoomCalendarGrid';
// BookingTooltip: may be used standalone in other contexts
// (already exported above via export * from './BookingTooltip')
