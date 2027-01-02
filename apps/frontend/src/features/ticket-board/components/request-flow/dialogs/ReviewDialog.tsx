import { useState } from 'react';
import { ManagerSelector } from '@/features/request-center/components/eform/ManagerSelector';
import type { ApprovalRoute, HardwareSource } from '../flowTypes';
import { FlowDialog } from './FlowDialog';

export interface ReviewChoice {
    route: ApprovalRoute;
    managerId: string;
    gmId: string;
    hardwareSource: HardwareSource | null;
}

const ROUTES: Array<{ value: ApprovalRoute; label: string; hint: string; button: string }> = [
    { value: 'NONE', label: 'Tanpa persetujuan', hint: 'Langsung diproses IT (mis. stok tersedia, akses folder standar).', button: 'Langsung proses' },
    { value: 'MANAGER', label: 'Atasan saja', hint: 'Atasan pemohon menandatangani, lalu IT memproses.', button: 'Kirim ke penyetuju' },
    { value: 'MANAGER_GM', label: 'Atasan + GM', hint: 'Atasan lalu GM menandatangani berurutan.', button: 'Kirim ke penyetuju' },
];

const SOURCES: Array<{ value: HardwareSource; label: string; hint: string }> = [
    { value: 'ANNUAL_BUDGET', label: 'Budget tahunan', hint: 'Sudah ada di anggaran tahun ini.' },
    { value: 'NON_BUDGET', label: 'Non-budget', hint: 'Di luar anggaran; butuh persetujuan.' },
    { value: 'IT_STOCK', label: 'Stok IT', hint: 'Diambil dari stok yang ada, tanpa pembelian.' },
];

/** Can IT send this review? The route decides who must be named; a hardware request also needs the source of its items. */
export function reviewReady(choice: ReviewChoice, isHardware: boolean): boolean {
    if (isHardware && !choice.hardwareSource) return false;
    if (choice.route === 'NONE') return true;
    if (!choice.managerId) return false;
    return choice.route === 'MANAGER' || Boolean(choice.gmId);
}

/** The body of POST /request-flow/:id/review: only the people the route uses, and the source for hardware. */
export function reviewPayload(choice: ReviewChoice, isHardware: boolean, message: string): Record<string, string> {
    const payload: Record<string, string> = { route: choice.route };
    if (choice.route !== 'NONE') payload.managerId = choice.managerId;
    if (choice.route === 'MANAGER_GM') payload.gmId = choice.gmId;
    if (isHardware && choice.hardwareSource) payload.hardwareSource = choice.hardwareSource;
    if (message.trim()) payload.message = message.trim();
    return payload;
}

interface ReviewDialogProps {
    open: boolean;
    onClose: () => void;
    isHardware: boolean;
    /** The manager the requester proposed, if any: the starting point. */
    proposedManagerId?: string | null;
    initialRoute?: ApprovalRoute | null;
    initialGmId?: string | null;
    initialHardwareSource?: HardwareSource | null;
    signedManager?: boolean;
    signedGm?: boolean;
    requesterId?: string;
    /** The ticket under review: approvers are listed from its own site only. */
    ticketId?: string;
    onEditItems?: () => void;
    labels?: { manager: string; kadiv?: string; gm: string };
    /** Names the requester typed by hand (no account yet): IT must pick a registered approver, this only reminds who was meant. */
    requesterPicks?: { manager?: string; gm?: string };
    onSubmit: (payload: Record<string, string>) => Promise<unknown>;
}

/** IT's review: where the items come from (hardware), who must approve, and a message for them. */
export function ReviewDialog({
    open, onClose, isHardware, proposedManagerId, initialRoute, initialGmId, initialHardwareSource,
    signedManager = false, signedGm = false, requesterId, ticketId, onSubmit, onEditItems, labels, requesterPicks,
}: ReviewDialogProps) {
    const [choice, setChoice] = useState<ReviewChoice>({
        route: initialRoute ?? (proposedManagerId ? 'MANAGER' : 'NONE'),
        managerId: proposedManagerId ?? '',
        gmId: initialGmId ?? '',
        hardwareSource: initialHardwareSource ?? null,
    });
    const isRouteAllowed = (value: ApprovalRoute) => {
        if (!signedManager && !signedGm) return true;
        if (signedGm) return value === 'MANAGER_GM';
        return value !== 'NONE';
    };
    const [message, setMessage] = useState('');
    const routes = labels && labels.manager !== 'Atasan' ? ROUTES.map((entry) => entry.value === 'NONE' ? entry : {
        ...entry, label: entry.value === 'MANAGER' ? `${labels.manager} saja` : `${labels.manager} + ${labels.gm}`,
        hint: entry.value === 'MANAGER' ? `${labels.manager} menandatangani, lalu IT memproses.` : `${labels.manager} lalu ${labels.gm} menandatangani berurutan.`,
    }) : ROUTES;
    const route = routes.find((r) => r.value === choice.route)!;
    const optionsUrl = ticketId ? `/request-flow/${ticketId}/approver-options` : undefined;

    return (
        <FlowDialog
            open={open} onClose={onClose} title="Tinjau permintaan" intro="Tentukan siapa yang harus menyetujui. Anda yang mengatur alurnya."
            submitLabel={route.button} canSubmit={reviewReady(choice, isHardware)} onSubmit={() => onSubmit(reviewPayload(choice, isHardware, message))}
        >
            {onEditItems && <button type="button" className="req-btn" onClick={onEditItems}>Ubah isian permintaan</button>}
            {isHardware && (
                <div role="radiogroup" aria-label="Sumber barang" className="req-dialog__choices">
                    <b>Barang berasal dari</b>
                    {SOURCES.map((source) => (
                        <button
                            key={source.value} type="button" role="radio" aria-checked={choice.hardwareSource === source.value}
                            aria-label={source.label} className={choice.hardwareSource === source.value ? 'is-on' : ''}
                            onClick={() => setChoice((c) => ({ ...c, hardwareSource: source.value }))}
                        >
                            <b>{source.label}</b><span>{source.hint}</span>
                        </button>
                    ))}
                </div>
            )}
            <div role="radiogroup" aria-label="Alur persetujuan" className="req-dialog__choices">
                <b>Persetujuan</b>
                {routes.map((r) => (
                    <button
                        key={r.value} type="button" role="radio" aria-checked={choice.route === r.value}
                        aria-label={r.label} className={choice.route === r.value ? 'is-on' : ''}
                        disabled={!isRouteAllowed(r.value)}
                        onClick={() => setChoice((c) => ({ ...c, route: r.value }))}
                    >
                        <b>{r.label}</b><span>{r.hint}</span>
                    </button>
                ))}
            </div>
            {choice.route !== 'NONE' && (
                signedManager ? (
                    <p className="req-dialog__hint">{labels?.manager ?? 'Atasan'} sudah menandatangani dan tetap dipertahankan.</p>
                ) : (
                    <>
                        {requesterPicks?.manager && !choice.managerId && (
                            <p className="req-dialog__hint">Pemohon menyebut {labels?.manager ?? 'Atasan'}: <b>{requesterPicks.manager}</b> (belum punya akun). Pilih penyetuju terdaftar.</p>
                        )}
                        <ManagerSelector
                            idPrefix="review-manager" label={labels?.manager ?? "Atasan"} currentUserId={requesterId} selectedId={choice.managerId} optionsUrl={optionsUrl}
                            onSelect={(id) => setChoice((c) => ({ ...c, managerId: id }))}
                        />
                    </>
                )
            )}
            {choice.route === 'MANAGER_GM' && (
                signedGm ? (
                    <p className="req-dialog__hint">{labels?.gm ?? 'GM'} sudah menandatangani dan tetap dipertahankan.</p>
                ) : (
                    <>
                        {requesterPicks?.gm && !choice.gmId && (
                            <p className="req-dialog__hint">Pemohon menyebut {labels?.gm ?? 'GM'}: <b>{requesterPicks.gm}</b> (belum punya akun). Pilih penyetuju terdaftar.</p>
                        )}
                        <ManagerSelector
                            idPrefix="review-gm" label={labels?.gm ?? "GM"} currentUserId={requesterId} selectedId={choice.gmId} optionsUrl={optionsUrl}
                            onSelect={(id) => setChoice((c) => ({ ...c, gmId: id }))}
                        />
                        {signedManager && (
                            <p className="req-dialog__hint">Setelah disimpan, GM aktif dapat menyetujui di aplikasi atau ICT dapat mengimpor scan TTD kertas GM.</p>
                        )}
                    </>
                )
            )}
            <label className="req-dialog__field">
                <span>Pesan untuk penyetuju (tidak wajib)</span>
                <textarea value={message} onChange={(event) => setMessage(event.target.value)} aria-label="Pesan" />
            </label>
        </FlowDialog>
    );
}
