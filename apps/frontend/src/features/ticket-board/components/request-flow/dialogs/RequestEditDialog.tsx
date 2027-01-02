import { useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { EformRequestForm } from '@/features/client/components/create-request/EformRequestForm';
import { HardwareRequestForm } from '@/features/client/components/create-request/HardwareRequestForm';
import { useAuth } from '@/stores/useAuth';
import { TicketActionDialog } from '../../ticket-detail/TicketActionDialog';
import { needsNoSignedForm, type RequestFlowView } from '../flowTypes';
import { basketFromItems, type CatalogEntry } from '../picker/basket';
import { FlowDialog } from './FlowDialog';
import { initialAnswers, willVoidSignedForm } from './signedAnswers';

interface Props {
    view: RequestFlowView;
    ticketId: string;
    ticketNumber: string;
    ticketTitle: string;
    catalog: CatalogEntry[];
    onClose: () => void;
    onSave: (kind: 'hardware' | 'eform', payload: Record<string, unknown>) => Promise<unknown>;
}

const HARDWARE_FIELDS = ['title', 'justification', 'division', 'recipients', 'items'];
const EFORM_FIELDS = ['requesterDepartment', 'requesterDivision', 'requesterJobTitle', 'startDate', 'endDate', 'formData', 'requestedWebsites', 'networkPurpose', 'synologyAccountStatus', 'synologyAccountName', 'selectedNasServers'];

export function RequestEditDialog({ view, ticketId, ticketNumber, ticketTitle, catalog, onClose, onSave }: Props) {
    const { user } = useAuth();
    const [payload, setPayload] = useState<Record<string, unknown> | null>(null);
    const [reason, setReason] = useState('');
    const signed = view.approvals?.some((row) => row.signed);
    const kind = view.kind === 'HARDWARE' ? 'hardware' : 'eform';
    const fields = kind === 'hardware' ? HARDWARE_FIELDS : EFORM_FIELDS;
    const eformInitial = view.eform ? initialAnswers(view.eform, view.managerId) : null;
    const voidsSignedForm = Boolean(payload && eformInitial && willVoidSignedForm(view, eformInitial, payload));
    const save = async () => {
        await onSave(kind, { ...Object.fromEntries(fields.filter((key) => key in (payload ?? {})).map((key) => [key, payload?.[key]])), reason: reason.trim() });
        try { localStorage.removeItem(`idesk:req-edit:${user?.id ?? ''}:${ticketId}`); } catch { /* storage may be blocked */ }
    };
    const formProps = { userId: user?.id ?? '', userName: user?.fullName ?? '', userDepartment: '', onCancel: onClose, onSubmit: async (next: Record<string, unknown>) => { setPayload(next); } };
    return <>
        <TicketActionDialog open onClose={onClose} title={`Mode Ubah · ${ticketNumber}`}>
            <div className="ticket-action-inner req-dialog req-edit-shell">
                <div className="req-editbar"><h2>Mode Ubah · {ticketNumber}</h2><p>Perbarui isian yang sudah diajukan.</p></div>
                {view.hardware && <HardwareRequestForm {...formProps} catalog={catalog} edit={{ ticketId, initial: {
                    title: ticketTitle, justification: view.hardware.justification ?? '', division: view.hardware.division,
                    recipients: view.hardware.recipients, managerId: view.managerId ?? '', signature: null,
                    lines: basketFromItems(view.hardware.items),
                } }} />}
                {view.eform && eformInitial && <EformRequestForm {...formProps} signerRuleVersion={view.signerRuleVersion ?? null} today={view.eform.startDate} edit={{ ticketId, initial: eformInitial }} />}
            </div>
        </TicketActionDialog>
        {payload && <FlowDialog open onClose={() => setPayload(null)} title="Simpan perubahan?" submitLabel="Simpan perubahan" canSubmit={reason.trim().length >= 5}
            onSubmit={async () => { await save(); onClose(); }} closeOnSuccess={false}>
            {voidsSignedForm && <div className="req-warn"><TriangleAlert className="req-warn__lead" aria-hidden="true" /><div><b>{needsNoSignedForm(view) ? 'Form ber-TTD tidak dipakai lagi' : 'Form ber-TTD harus diupload ulang'}</b>
                <p>Form yang sudah diupload tidak cocok lagi dengan isian baru.{needsNoSignedForm(view) ? ' Form baru tidak wajib.' : ''}</p></div></div>}
            {signed && <div className="req-warn"><TriangleAlert aria-hidden="true" /><div><b>Tanda tangan atasan akan diulang</b>
                <p>Persetujuan kembali ke langkah pertama. Tanda tangan lama tidak berlaku lagi.</p></div></div>}
            <div className="req-compare"><span>Dokumen v{view.documentVersion}</span><span aria-hidden="true">→</span><b>Dokumen v{view.documentVersion + 1}</b></div>
            {!voidsSignedForm && <p>Isian sebelum dan sesudah dicatat di riwayat, dan penyetuju terkait diberi tahu.</p>}
            {view.hardware && <p>Barang yang sudah dibeli atau tiba tidak berubah.</p>}
            <label className="req-dialog__field"><span>Alasan perubahan</span><textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} placeholder="Minimal 5 karakter" /></label>
        </FlowDialog>}
    </>;
}
