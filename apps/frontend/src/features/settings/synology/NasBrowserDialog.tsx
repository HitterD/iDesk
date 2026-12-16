import React from 'react';
import { ArrowUp, Database, Folder } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { SetEmpty } from '@/features/settings/components/SettingsLayout';
import { formatBytes } from '@/features/settings/storage/storageModel';
import type { NasItem } from './synologyModel';
import type { useNasBrowser } from './useSynology';

interface Props {
    browser: ReturnType<typeof useNasBrowser>;
    picked: NasItem | null;
    onPickFile: (item: NasItem) => void;
    onConfirm: () => void;
}

export const NasBrowserDialog: React.FC<Props> = ({ browser, picked, onPickFile, onConfirm }) => {
    const restore = browser.mode === 'restore';
    return (
        <Dialog open={browser.isOpen} onOpenChange={(o) => !o && browser.close()}>
            <DialogContent className="max-w-xl">
                <DialogHeader>
                    <DialogTitle>{restore ? 'Pilih file backup di NAS' : 'Pilih folder tujuan'}</DialogTitle>
                    <DialogDescription>{restore ? 'Pilih file .sql.gz yang mau dipulihkan.' : 'Buka folder sampai ketemu tujuan backup, lalu pilih.'}</DialogDescription>
                </DialogHeader>
                <div className="nas-path">
                    <Button variant="subtle" size="sm" onClick={browser.up} disabled={browser.path === '/' || browser.busy}><ArrowUp className="h-3.5 w-3.5" />Naik</Button>
                    <span className="truncate">{browser.path}</span>
                </div>
                <div className="nas-list" aria-busy={browser.busy}>
                    {browser.busy ? <SetEmpty>Memuat dari Synology…</SetEmpty> : browser.items.length === 0 ? <SetEmpty>Folder ini kosong.</SetEmpty> : (
                        browser.items.map((it) => (
                            <button key={it.path} type="button" className="nas-item" aria-pressed={picked?.path === it.path}
                                onClick={() => (it.isDir ? browser.enter(it.path) : restore && onPickFile(it))}>
                                {it.isDir ? <Folder /> : <Database />}
                                <span className="truncate">{it.name}</span>
                                {it.size ? <small>{formatBytes(it.size)}</small> : null}
                            </button>
                        ))
                    )}
                </div>
                <DialogFooter>
                    <Button variant="soft" onClick={browser.close}>Batal</Button>
                    <Button variant="primary" onClick={onConfirm} disabled={browser.busy || (restore && !picked)}>
                        {restore ? (picked ? `Pulihkan ${picked.name}` : 'Pilih file') : 'Pakai folder ini'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};
