import { useState } from 'react';
import { EformSignedUploadBox } from '@/features/client/components/create-request/EformSignedUploadBox';
import { requiredSigners, type SignerPolicy, type SignerRuleVersion } from '@/features/client/components/create-request/eformRules';
import { signingMethodsFor } from '@/features/client/components/create-request/requestGuideConfig';
import '@/features/client/components/create-request/request-guide.css';
import { FlowDialog } from './FlowDialog';

interface UploadSignedFormDialogProps {
    open: boolean;
    onClose: () => void;
    isReupload?: boolean;
    formType?: string;
    signerRuleVersion?: SignerRuleVersion | null;
    signerPolicy?: SignerPolicy | null;
    onSubmit: (files: File[]) => Promise<unknown>;
}

/**
 * Requester (or ICT on their behalf) uploads 1-3 signed E-Form files (PDF/JPG/PNG <= 10 MB).
 * Leads with digital signing (no print), then wet-ink print & scan, matching the ticket's rule version and signer policy.
 */
export function UploadSignedFormDialog({
    open,
    onClose,
    isReupload = false,
    formType,
    signerRuleVersion = null,
    signerPolicy = null,
    onSubmit,
}: UploadSignedFormDialogProps) {
    const [files, setFiles] = useState<File[]>([]);
    const required = formType === 'VPN' && signerRuleVersion === 'VPN_2027' && signerPolicy
        ? requiredSigners(signerPolicy, 'VPN', signerRuleVersion)
        : undefined;
    const methods = signingMethodsFor(formType, signerRuleVersion, required);

    return (
        <FlowDialog
            open={open}
            onClose={onClose}
            title={isReupload ? 'Upload ulang form ber-TTD' : 'Upload form ber-TTD'}
            intro="Unggah form lengkap, bukan gambar tanda tangan saja. Versi lama tetap tersimpan."
            submitLabel="Kirim form ber-TTD"
            canSubmit={files.length > 0}
            onSubmit={async () => { await onSubmit(files); }}
        >
            <div className="gd-methods sf-create__methods">
                {methods.map((method) => (
                    <div key={method.title} className="gd-method">
                        <b>{method.title}</b>
                        <p>{method.body}</p>
                    </div>
                ))}
            </div>
            <EformSignedUploadBox files={files} onChange={setFiles} />
            <p className="req-dialog__hint">
                Pastikan semua tanda tangan di form serta tanggalnya terbaca. ICT akan memeriksa lalu memberi akses.
            </p>
        </FlowDialog>
    );
}
