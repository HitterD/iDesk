import { useState } from 'react';
import { format, getYear, setMonth, setYear } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import { ChevronDown, ChevronLeft, ChevronRight, Grid3x3, UserRound, UserRoundCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ModernCalendar } from '@/components/ui/ModernCalendar';
import { SegmentedControl, type SegmentedOption } from '@/components/ui/segmented-control';
import { ResSearch } from '@/components/resources/ResourceParts';
import { cn } from '@/lib/utils';
import type { CalendarView } from '../hooks/useCalendarView';
import { rangeBounds, type MatrixRange } from '../utils/scheduleMatrix';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agt', 'Sep', 'Okt', 'Nov', 'Des'];

const VIEW_OPTIONS: SegmentedOption<CalendarView>[] = [
    { value: 'matrix', label: 'Matriks Semua Akun', icon: Grid3x3 },
    { value: 'my-bookings', label: 'Bookingan Saya', icon: UserRound },
];

const RANGE_OPTIONS: SegmentedOption<MatrixRange>[] = [
    { value: 'day', label: 'Hari' },
    { value: 'week', label: 'Minggu' },
    { value: 'month', label: 'Bulan' },
];

const PREV_LABEL: Record<MatrixRange, string> = { day: 'Hari sebelumnya', week: 'Minggu sebelumnya', month: 'Bulan sebelumnya' };
const NEXT_LABEL: Record<MatrixRange, string> = { day: 'Hari berikutnya', week: 'Minggu berikutnya', month: 'Bulan berikutnya' };

interface ZoomCalendarHeaderProps {
    view: CalendarView;
    range: MatrixRange;
    currentDate: Date;
    onViewChange: (view: CalendarView) => void;
    onRangeChange: (range: MatrixRange) => void;
    onPrev: () => void;
    onNext: () => void;
    onToday: () => void;
    onNavigateToDate: (date: Date) => void;
    searchQuery: string;
    onSearchChange: (q: string) => void;
    onlyMine: boolean;
    onOnlyMineChange: (on: boolean) => void;
    className?: string;
}

/** "14 – 27 Des 2026", or across months "29 Des 2026 – 11 Jan 2027". */
export function rangeTitle(range: MatrixRange, date: Date): string {
    if (range === 'month') return format(date, 'MMMM yyyy', { locale: idLocale });
    if (range === 'day') return format(date, 'EEEE, d MMM yyyy', { locale: idLocale });
    const { start, end } = rangeBounds(range, date);
    if (start.getFullYear() !== end.getFullYear()) {
        return `${format(start, 'd MMM yyyy', { locale: idLocale })} – ${format(end, 'd MMM yyyy', { locale: idLocale })}`;
    }
    if (start.getMonth() !== end.getMonth()) {
        return `${format(start, 'd MMM', { locale: idLocale })} – ${format(end, 'd MMM yyyy', { locale: idLocale })}`;
    }
    return `${format(start, 'd')} – ${format(end, 'd MMM yyyy', { locale: idLocale })}`;
}

/** Page controls: view tabs, range, period navigation with a date picker, search and "Punya saya". */
export function ZoomCalendarHeader({
    view, range, currentDate, onViewChange, onRangeChange, onPrev, onNext, onToday, onNavigateToDate,
    searchQuery, onSearchChange, onlyMine, onOnlyMineChange, className,
}: ZoomCalendarHeaderProps) {
    const [pickerOpen, setPickerOpen] = useState(false);
    const [pickerYear, setPickerYear] = useState(getYear(currentDate));
    const matrix = view === 'matrix';
    const title = rangeTitle(range, currentDate);

    const pickMonth = (monthIndex: number) => {
        onNavigateToDate(setMonth(setYear(currentDate, pickerYear), monthIndex));
        setPickerOpen(false);
    };

    return (
        <div className={cn('res-filters zm-head', className)}>
            <SegmentedControl aria-label="Tampilan" className="dash-seg" options={VIEW_OPTIONS} value={view} onValueChange={onViewChange} />
            {matrix && (
                <>
                    <span className="zm-head-sep" aria-hidden="true" />
                    <button type="button" className="res-back" onClick={onPrev} aria-label={PREV_LABEL[range]}><ChevronLeft aria-hidden="true" /></button>
                    <Button variant="soft" onClick={onToday}>Hari ini</Button>
                    <button type="button" className="res-back" onClick={onNext} aria-label={NEXT_LABEL[range]}><ChevronRight aria-hidden="true" /></button>
                    <Popover open={pickerOpen} onOpenChange={(open) => { setPickerOpen(open); if (open) setPickerYear(getYear(currentDate)); }}>
                        <PopoverTrigger asChild>
                            <button type="button" className="zm-title" aria-label={`Pilih tanggal: ${title}`}>
                                <span className="truncate">{title}</span><ChevronDown aria-hidden="true" />
                            </button>
                        </PopoverTrigger>
                        <PopoverContent className="w-auto p-3 rounded-2xl" align="start">
                            {range === 'month' ? (
                                <div className="w-64">
                                    <div className="flex items-center justify-between mb-3 pb-2 border-b border-border">
                                        <button type="button" className="res-icon-btn" onClick={() => setPickerYear((y) => y - 1)} aria-label="Tahun sebelumnya"><ChevronLeft aria-hidden="true" /></button>
                                        <div className="font-semibold text-sm">{pickerYear}</div>
                                        <button type="button" className="res-icon-btn" onClick={() => setPickerYear((y) => y + 1)} aria-label="Tahun berikutnya"><ChevronRight aria-hidden="true" /></button>
                                    </div>
                                    <div className="grid grid-cols-3 gap-1.5">
                                        {MONTHS.map((month, idx) => {
                                            const current = currentDate.getMonth() === idx && currentDate.getFullYear() === pickerYear;
                                            return <Button key={month} variant={current ? 'primary' : 'subtle'} onClick={() => pickMonth(idx)}>{month}</Button>;
                                        })}
                                    </div>
                                </div>
                            ) : (
                                <ModernCalendar selected={currentDate} onSelect={(date) => { onNavigateToDate(date); setPickerOpen(false); }} />
                            )}
                        </PopoverContent>
                    </Popover>
                    <SegmentedControl aria-label="Rentang" className="dash-seg" options={RANGE_OPTIONS} value={range} onValueChange={onRangeChange} />
                    <span className="res-spacer" />
                    <ResSearch id="zoom-search" className="zm-search" value={searchQuery} onChange={onSearchChange}
                        placeholder="Cari judul, pemesan, atau akun" label="Cari meeting" />
                    <button type="button" className={cn('queue-pop zm-mine', onlyMine && 'is-on')} aria-pressed={onlyMine}
                        onClick={() => onOnlyMineChange(!onlyMine)} title="Tonjolkan meeting milik Anda">
                        <UserRoundCheck aria-hidden="true" /><span className="queue-pop-v">Punya saya</span>
                    </button>
                </>
            )}
        </div>
    );
}
