import React, { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SetEmpty, SetGroup, SetTable, SetTd, SetTr } from '../components/SettingsLayout';
import { SetSaveBar, useReportUnsaved } from '../components/SettingsUnsaved';
import { ManualCleanup } from '../storage/ManualCleanup';
import { RetentionPolicies } from '../storage/RetentionPolicies';
import { CleanupConfirm, CompressConfirm } from '../storage/StorageDialogs';
import type { CleanupRange, StorageStats } from '../storage/storageModel';
import { FOLDER_LABEL, compressionOf, formatBytes } from '../storage/storageModel';
import { useCleanup, useCompression, useStorageSettings } from '../storage/useStorageSettings';

const UsageTable: React.FC<{ stats: StorageStats; refreshing: boolean; onRefresh: () => void }> = ({ stats, refreshing, onRefresh }) => (
    <SetGroup flush title="Pemakaian" sub={`${formatBytes(stats.total.sizeBytes)} dalam ${stats.total.count.toLocaleString('id-ID')} file`}
        actions={<Button variant="subtle" size="sm" onClick={onRefresh} loading={refreshing}><RefreshCw className="h-3.5 w-3.5" />Muat ulang</Button>}>
        <SetTable cols="minmax(160px,1.6fr) 1fr 1fr" head={['Folder', 'File', 'Ukuran']} label="Pemakaian penyimpanan">
            {Object.entries(stats.byFolder ?? {}).map(([folder, s]) => (
                <SetTr key={folder}>
                    <SetTd label="Folder" main>{FOLDER_LABEL[folder] ?? folder}</SetTd>
                    <SetTd label="File" className="tabular-nums">{s.count.toLocaleString('id-ID')}</SetTd>
                    <SetTd label="Ukuran" className="tabular-nums">{formatBytes(s.sizeBytes)}</SetTd>
                </SetTr>
            ))}
        </SetTable>
    </SetGroup>
);

export default function FileRetentionSettings() {
    const { stats, draft, setDraft, isDirty, isLoading, isFetching, refetch, reset, save } = useStorageSettings();
    const [range, setRange] = useState<CleanupRange | null>(null);
    const cleanup = useCleanup();
    const compress = useCompression(draft);
    useReportUnsaved(isDirty);

    if (isLoading) return <SetEmpty>Memuat pengaturan penyimpanan…</SetEmpty>;
    if (!draft || !stats) return <SetEmpty action={<Button variant="soft" size="sm" onClick={() => refetch()}>Coba lagi</Button>}>Pengaturan penyimpanan tidak bisa dimuat.</SetEmpty>;

    return (
        <div>
            <UsageTable stats={stats} refreshing={isFetching} onRefresh={() => refetch()} />
            <RetentionPolicies draft={draft} onChange={setDraft} previewing={compress.preview.isPending}
                onCompressNow={() => compress.preview.mutate()} />
            <SetSaveBar isDirty={isDirty} saving={save.isPending} onCancel={reset} onSave={() => save.mutate(draft)} saveLabel="Simpan aturan" />
            <ManualCleanup loading={cleanup.preview.isPending} onPreview={(r) => { setRange(r); cleanup.preview.mutate(r); }} />
            <CleanupConfirm preview={cleanup.preview.data ?? null} busy={cleanup.execute.isPending}
                onClose={() => cleanup.preview.reset()} onConfirm={() => range && cleanup.execute.mutate(range)} />
            <CompressConfirm preview={compress.preview.data ?? null} days={compressionOf(draft).retentionDays} busy={compress.execute.isPending}
                onClose={() => compress.preview.reset()} onConfirm={() => compress.execute.mutate()} />
        </div>
    );
}
