import { ArrowLeft, KeyRound } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import api from '@/lib/api';
import { useAuth } from '@/stores/useAuth';
import { getApiErrorMessage } from '@/features/client/components/resolution/resolutionApi';
import { RequestTypeTag } from '@/features/ticket-board/components/request-flow/RequestTypeTag';
import type { CatalogEntry } from '@/features/ticket-board/components/request-flow/picker/basket';
import type { RequestTicketType } from '../create-ticket/createTicketConfig';
import { EformRequestForm } from './EformRequestForm';
import { HardwareRequestForm } from './HardwareRequestForm';
import { VPN_2027_RULE_VERSION, type ServerSignerPolicyResponse } from './eformRules';
import { RequestGuidePanel } from './RequestGuidePanel';
import type { RenewSource } from './eformPrefill';

interface RequestFormScreenProps {
    type: RequestTicketType;
    onBack: () => void;
    /** Ticket id of the access being renewed (`?renewFrom=`). */
    renewFrom: string | null;
}

const COPY = {
    hardware: { kind: 'HARDWARE' as const, title: 'Hardware Request', sub: 'Ajukan perangkat baru, upgrade, penggantian aset, atau penjadwalan pemasangan.' },
    eform: { kind: 'EFORM' as const, title: 'E-Form Request', sub: 'Minta akses VPN, website, network, email, flashdisk, atau folder NAS dengan form bertanda tangan.' },
};

const wibToday = (): string => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

/** The create screen of a Hardware or E-Form request: header, the right form, and where the new ticket opens. */
export function RequestFormScreen({ type, onBack, renewFrom }: RequestFormScreenProps) {
    const navigate = useNavigate();
    const { user } = useAuth();
    const copy = COPY[type];
    const newEform = type === 'eform' && !renewFrom;

    // The profile carries the department name (the auth store only has its id).
    const profile = useQuery<{ department?: { name?: string }; jobTitle?: string } | null>({
        queryKey: ['request-form', 'profile'],
        queryFn: async () => { try { return (await api.get('/users/me')).data; } catch { return null; } },
        staleTime: 60_000,
    });
    // Until it is known (or when it cannot be read) both signers are asked for, like the server's default.
    const signers = useQuery<ServerSignerPolicyResponse>({
        queryKey: ['request-form', 'signer-policy', user?.id],
        enabled: type === 'eform' && Boolean(user),
        queryFn: async () => (await api.get('/request-flow/eform/signer-policy')).data,
        staleTime: 60_000,
    });
    const signerPolicy = signers.data?.policy ?? 'STANDARD';
    const signerRuleVersion = signers.data?.vpnRuleVersion ?? VPN_2027_RULE_VERSION;
    const vpnRequired = signers.data?.vpnRequired ?? null;
    const department = profile.data?.department?.name ?? '';
    const jobTitle = profile.data?.jobTitle ?? '';

    const catalog = useQuery<CatalogEntry[]>({
        queryKey: ['request-form', 'catalog'],
        enabled: type === 'hardware',
        queryFn: async () => ((await api.get('/hardware-requests/catalog')).data?.data ?? []) as CatalogEntry[],
        staleTime: 5 * 60_000,
    });
    const renew = useQuery<RenewSource | null>({
        queryKey: ['request-form', 'renew', renewFrom],
        enabled: type === 'eform' && Boolean(renewFrom),
        queryFn: async () => {
            const flow = (await api.get(`/request-flow/${renewFrom}`)).data;
            const eform = flow?.eform;
            if (!eform) return null;
            return { ticketId: renewFrom!, eform, managerId: flow.managerId };
        },
    });

    if (!user) return null;
    const waiting = (type === 'hardware' && catalog.isLoading) || (type === 'eform' && Boolean(renewFrom) && renew.isLoading);

    const create = async (payload: Record<string, unknown>, files?: File[]) => {
        try {
            const created = (await api.post(`/request-flow/${type}`, payload)).data as { ticketId: string; ticketNumber: string };
            if (files?.length) {
                try {
                    const formData = new FormData();
                    files.forEach((f) => formData.append('files', f));
                    await api.post(`/request-flow/${created.ticketId}/signed-form?initial=true`, formData, {
                        headers: { 'Content-Type': 'multipart/form-data' },
                    });
                } catch {
                    toast.warning(`Tiket ${created.ticketNumber} dibuat, namun form ber-TTD gagal diunggah. Unggah ulang di halaman tiket.`);
                }
            }
            toast.success(`Tiket ${created.ticketNumber} dibuat`);
            navigate(`${user.role === 'USER' ? '/client' : ''}/tickets/${created.ticketId}`);
        } catch (err) {
            throw new Error(getApiErrorMessage(err, 'Gagal mengirim permintaan. Coba lagi.'));
        }
    };

    return (
        <div className={`ct-page ct-page-form${newEform ? ' ct-eform-create' : ''}`}>
            <header className="ct-catalog-head">
                <button type="button" onClick={onBack} aria-label="Kembali" className="ct-back"><ArrowLeft aria-hidden="true" /></button>
                {newEform && <span className="ct-eform-create__icon"><KeyRound aria-hidden="true" /></span>}
                <div className="min-w-0">
                    <h1>{newEform ? 'Permintaan akses · E-Form' : copy.title} <RequestTypeTag kind={copy.kind} size={newEform ? 'sm' : 'lg'} /></h1>
                    <p>{!newEform ? copy.sub : signerPolicy === 'OPTIONAL' ? 'Isi lalu kirim. Tanda tangan penandatangan tidak wajib.' : 'Isi form, tanda tangani secara digital atau di kertas, lalu unggah.'}</p>
                </div>
            </header>
            {type === 'hardware' && <RequestGuidePanel kind="HARDWARE" userId={user.id} />}
            {waiting ? <p aria-busy="true">Memuat…</p> : type === 'hardware' ? (
                <HardwareRequestForm userId={user.id} userName={user.fullName} userDepartment={department} catalog={catalog.data ?? []} onSubmit={create} onCancel={onBack} />
            ) : (
                <EformRequestForm userId={user.id} userName={user.fullName} userDepartment={department} userJobTitle={jobTitle} signerPolicy={signerPolicy} signerRuleVersion={signerRuleVersion} vpnRequired={vpnRequired} today={wibToday()} renew={renew.data ?? undefined} onSubmit={create} onCancel={onBack} />
            )}
        </div>
    );
}
