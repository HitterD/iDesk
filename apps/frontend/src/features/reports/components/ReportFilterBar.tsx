import React, { useState } from 'react';
import { format, parseISO } from 'date-fns';
import { CalendarRange, ChevronDown, ChevronLeft, ChevronRight, Download, Eye, FileText, Sheet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ModernDatePicker } from '@/components/ui/ModernDatePicker';
import {
    DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { ALL_TEAMS_LABEL, REPORT_TEAMS_SCOPE_TITLE, TEAM_FILTER_ORDER, reportTeamLabel, type ReportTeam } from '../reportTeams';
import {
    MAX_PERIOD_DAYS, MONTHS_SHORT, lastMonth, lastQuarter, monthPeriod, periodDays, periodLabel, presetOf, thisMonth, thisQuarter, wholeMonth, type ReportPeriod,
} from '../overview/period';

const ALL_VALUE = 'ALL';

interface PeriodPopProps { value: ReportPeriod; onChange: (p: ReportPeriod) => void; now?: Date }

/** "Periode": this or last month or quarter, any month, or a date range. Applies to every tab and export. */
export const PeriodPop: React.FC<PeriodPopProps> = ({ value, onChange, now = new Date() }) => {
    const [open, setOpen] = useState(false);
    const month = wholeMonth(value);
    const [viewYear, setViewYear] = useState(month?.year ?? now.getFullYear());
    const [draft, setDraft] = useState<ReportPeriod>(value);
    const preset = presetOf(value, now);
    const tooLong = periodDays(draft) > MAX_PERIOD_DAYS;
    const pick = (p: ReportPeriod) => { onChange(p); setOpen(false); };
    const label = periodLabel(value);
    return (
        <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) { setDraft(value); setViewYear(month?.year ?? now.getFullYear()); } }}>
            <PopoverTrigger asChild>
                <button type="button" className="queue-pop" aria-label={`Periode: ${label}`}>
                    <span className="queue-pop-k">Periode</span><span className="queue-pop-v">{label}</span><ChevronDown aria-hidden="true" />
                </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-[300px] p-3 rounded-2xl">
                <div className="grid gap-3">
                    <div className="rep-preset" role="group" aria-label="Pilihan cepat">
                        <button type="button" className="res-tag" aria-pressed={preset === 'this-month'} onClick={() => pick(thisMonth(now))}>Bulan ini</button>
                        <button type="button" className="res-tag" aria-pressed={preset === 'last-month'} onClick={() => pick(lastMonth(now))}>Bulan lalu</button>
                        <button type="button" className="res-tag" aria-pressed={preset === 'this-quarter'} onClick={() => pick(thisQuarter(now))}>Kuartal ini</button>
                        <button type="button" className="res-tag" aria-pressed={preset === 'last-quarter'} onClick={() => pick(lastQuarter(now))}>Kuartal lalu</button>
                    </div>
                    <div>
                        <div className="flex items-center justify-between mb-2">
                            <button type="button" className="res-icon-btn" onClick={() => setViewYear(viewYear - 1)} aria-label="Tahun sebelumnya"><ChevronLeft aria-hidden="true" /></button>
                            <b className="tabular-nums text-sm">{viewYear}</b>
                            <button type="button" className="res-icon-btn" disabled={viewYear >= now.getFullYear()} onClick={() => setViewYear(viewYear + 1)} aria-label="Tahun berikutnya"><ChevronRight aria-hidden="true" /></button>
                        </div>
                        <div className="grid grid-cols-4 gap-1" role="group" aria-label={`Bulan ${viewYear}`}>
                            {MONTHS_SHORT.map((m, i) => {
                                const on = month?.month === i + 1 && month.year === viewYear;
                                const future = viewYear > now.getFullYear() || (viewYear === now.getFullYear() && i > now.getMonth());
                                return (
                                    <button key={m} type="button" aria-pressed={on} disabled={future} onClick={() => pick(monthPeriod(i + 1, viewYear))}
                                        className={cn('h-8 rounded-lg text-[12.5px] font-medium transition-colors disabled:opacity-40', on ? 'bg-[hsl(var(--idesk-sapphire))] text-white' : 'hover:bg-[var(--dash-hover)]')}>
                                        {m}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                    <fieldset className="rep-range">
                        <legend><CalendarRange aria-hidden="true" />Rentang tanggal</legend>
                        <label>Dari
                            <ModernDatePicker value={parseISO(draft.startDate)} maxDate={parseISO(draft.endDate)} placeholder="Tanggal mulai"
                                onChange={(d) => setDraft({ ...draft, startDate: format(d, 'yyyy-MM-dd') })} />
                        </label>
                        <label>Sampai
                            <ModernDatePicker value={parseISO(draft.endDate)} minDate={parseISO(draft.startDate)} placeholder="Tanggal akhir"
                                onChange={(d) => setDraft({ ...draft, endDate: format(d, 'yyyy-MM-dd') })} />
                        </label>
                        {tooLong && <p className="rep-error" role="alert">Rentang paling panjang 1 tahun.</p>}
                        <Button variant="primary" size="sm" disabled={tooLong} onClick={() => pick(draft)}>Pakai rentang ini</Button>
                    </fieldset>
                </div>
            </PopoverContent>
        </Popover>
    );
};

interface TeamPopProps { locked?: ReportTeam; value: ReportTeam | null; onChange: (t: ReportTeam | null) => void }

/** "Tim ICT": agents see their own team only; admins and managers may pick any. */
export const TeamPop: React.FC<TeamPopProps> = ({ locked, value, onChange }) => locked ? (
    <span className="queue-pop" aria-label={`${REPORT_TEAMS_SCOPE_TITLE}: ${reportTeamLabel(locked)}`}>
        <span className="queue-pop-k">{REPORT_TEAMS_SCOPE_TITLE}</span><span className="queue-pop-v">{reportTeamLabel(locked)}</span>
    </span>
) : (
    <DropdownMenu>
        <DropdownMenuTrigger asChild>
            <button type="button" className="queue-pop" aria-label="Pilih tim">
                <span className="queue-pop-k">{REPORT_TEAMS_SCOPE_TITLE}</span>
                <span className="queue-pop-v">{value ? reportTeamLabel(value) : ALL_TEAMS_LABEL}</span>
                <ChevronDown aria-hidden="true" />
            </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" variant="compact" className="res-pop-menu" aria-label="Pilih tim">
            <DropdownMenuRadioGroup value={value ?? ALL_VALUE} onValueChange={(v) => onChange(v === ALL_VALUE ? null : (v as ReportTeam))}>
                <DropdownMenuRadioItem value={ALL_VALUE}>{ALL_TEAMS_LABEL}</DropdownMenuRadioItem>
                {TEAM_FILTER_ORDER.map((t) => <DropdownMenuRadioItem key={t} value={t}>{reportTeamLabel(t)}</DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
        </DropdownMenuContent>
    </DropdownMenu>
);

interface ExportMenuProps {
    /** Which PDF the current tab prints: "ringkasan" or "kinerja teknisi". */
    pdfName: string;
    /** Which Excel workbook the tab and period give: "bulanan", "kuartalan", "periode" or "kinerja teknisi". */
    excelName: string;
    disabled?: boolean;
    onPreview: () => void;
    onPdf: () => void;
    onExcel: () => void;
}

/** One "Ekspor" button: preview or download the tab's PDF, or download its Excel workbook. */
export const ExportMenu: React.FC<ExportMenuProps> = ({ pdfName, excelName, disabled, onPreview, onPdf, onExcel }) => (
    <DropdownMenu>
        <DropdownMenuTrigger asChild>
            <Button variant="primary" disabled={disabled} aria-label="Ekspor laporan"><Download aria-hidden="true" />Ekspor<ChevronDown aria-hidden="true" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" variant="wide" aria-label="Ekspor laporan">
            <DropdownMenuLabel>PDF {pdfName}</DropdownMenuLabel>
            <DropdownMenuItem onSelect={onPreview}><Eye aria-hidden="true" />Pratinjau PDF</DropdownMenuItem>
            <DropdownMenuItem onSelect={onPdf}><FileText aria-hidden="true" />Unduh PDF</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Excel {excelName}</DropdownMenuLabel>
            <DropdownMenuItem onSelect={onExcel}><Sheet aria-hidden="true" />Unduh Excel</DropdownMenuItem>
        </DropdownMenuContent>
    </DropdownMenu>
);
