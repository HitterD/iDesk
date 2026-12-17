import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { FlowDialog } from '@/features/ticket-board/components/request-flow/dialogs/FlowDialog';
import { fetchTechnicians, type TechnicianItem } from '../../api/installation.api';
import { useScheduleSelection } from '../../hooks/useScheduleSelection';
import type { HardwareRequestItem, SlotProposal } from '../../types';
import { buildSlotRange } from '../../utils/schedule-slot.util';
import { ItemPicker, TechnicianPicker } from './propose/ProposeParts';
import { SlotEditor } from './propose/SlotEditor';
import { MAX_SLOTS, nextSlot, proposeErrors, type BusySlot, type DraftSlot } from './propose/proposeRules';

const TECHS_STALE_MS = 5 * 60_000;

interface ScheduleProposeModalProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    requestId: string;
    arrivedItems: HardwareRequestItem[];
    defaultTechnicianId?: string;
    siteName?: string;
    /** What is being scheduled, shown under the title (e.g. the ticket title). */
    subject?: string;
    /** Installs per technician this week, shown beside each name. */
    technicianLoad?: Array<{ technicianId: string; count: number }>;
    /** Installs already on the calendar, to warn about a clash. */
    busy?: BusySlot[];
}

/** The technician to start on: the one picked, else the suggested one when listed, else the first. */
function useTechnicianChoice(technicians: TechnicianItem[], suggested?: string) {
    const [picked, setPicked] = useState('');
    const listed = (id?: string) => !!id && technicians.some((t) => t.id === id);
    const technicianId = listed(picked) ? picked : listed(suggested) ? suggested! : technicians[0]?.id ?? '';
    return [technicianId, setPicked] as const;
}

/** IT offers the requester up to three times for the install; the requester picks one, then the install ticket is made. */
export function ScheduleProposeModal({ open, onOpenChange, requestId, arrivedItems, defaultTechnicianId, siteName, subject, technicianLoad, busy = [] }: ScheduleProposeModalProps) {
    const { data: technicians = [], isLoading } = useQuery<TechnicianItem[]>({ queryKey: ['hardware-requests', 'technicians'], queryFn: () => fetchTechnicians(), staleTime: TECHS_STALE_MS });
    const [itemIds, setItemIds] = useState<string[]>(arrivedItems.map((i) => i.id));
    const [technicianId, setTechnicianId] = useTechnicianChoice(technicians, defaultTechnicianId);
    const [slots, setSlots] = useState<DraftSlot[]>(() => [nextSlot([])]);
    const [note, setNote] = useState('');
    const { propose } = useScheduleSelection(requestId);
    const errors = proposeErrors({ itemIds, technicianId, slots });
    const technicianName = technicians.find((t) => t.id === technicianId)?.fullName;
    const setSlot = (index: number, slot: DraftSlot) => setSlots((all) => all.map((s, i) => (i === index ? slot : s)));

    const submit = async () => {
        if (errors.length > 0) throw new Error(errors[0]);
        const finalSlots: SlotProposal[] = slots.map((s) => {
            const { start, end } = buildSlotRange(s.date, s.time, s.durationHours);
            return { start: start.toISOString(), end: end.toISOString() };
        });
        await propose({ itemIds, technicianId, slots: finalSlots, note: note.trim() || undefined });
    };

    return (
        <FlowDialog open={open} onClose={() => onOpenChange(false)} title="Usulkan jadwal pemasangan" submitLabel={slots.length > 1 ? `Kirim ${slots.length} pilihan waktu` : 'Kirim usulan waktu'}
            canSubmit={!isLoading && errors.length === 0} onSubmit={submit}
            intro={<>{subject && <b className="pp-subject">{subject}</b>}Pemohon memilih satu waktu, lalu tiket pemasangan dibuat untuk teknisi{siteName ? ` di ${siteName}` : ''}.</>}>
            <ol className="req-dialog__steps pp-steps">
                <li><span className="pp-step">1. Barang yang dipasang <small>{itemIds.length} dari {arrivedItems.length}</small></span><ItemPicker items={arrivedItems} selected={itemIds} onChange={setItemIds} /></li>
                <li><span className="pp-step">2. Teknisi</span>
                    <TechnicianPicker technicians={technicians} loading={isLoading} value={technicianId} onChange={setTechnicianId} load={technicianLoad} lightestId={defaultTechnicianId} />
                </li>
                <li><span className="pp-step">3. Pilihan waktu untuk pemohon <small>maksimal {MAX_SLOTS}</small></span>
                    {slots.map((slot, i) => (
                        <SlotEditor key={i} index={i} slot={slot} canRemove={slots.length > 1} technicianId={technicianId} technicianName={technicianName} busy={busy}
                            onChange={(s) => setSlot(i, s)} onRemove={() => setSlots((all) => all.filter((_, j) => j !== i))} />
                    ))}
                    {slots.length < MAX_SLOTS && <button type="button" className="req-btn pp-add" onClick={() => setSlots((all) => [...all, nextSlot(all)])}><Plus aria-hidden="true" />Tambah pilihan waktu</button>}
                </li>
                <li><label className="req-dialog__field"><span>4. Catatan untuk pemohon (boleh kosong)</span>
                    <textarea aria-label="Catatan untuk pemohon" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Contoh: mohon siapkan colokan listrik di meja kerja" />
                </label></li>
            </ol>
            {!isLoading && errors.length > 0 && (
                <div role="status" className="pp-blocked"><b>Belum bisa dikirim:</b><ul>{errors.map((e) => <li key={e}>{e}</li>)}</ul></div>
            )}
        </FlowDialog>
    );
}
