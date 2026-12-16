import React, { useMemo, useState } from 'react';
import { Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CannedResponseFormModal } from '@/components/ui/CannedResponses';
import { useDeleteSavedReply, useResetSavedReplies, useSavedReplies, type SavedReply } from '@/features/ticket-board/hooks/useSavedReplies';
import { ConfirmDialog } from '@/features/admin/components/ConfirmDialog';
import { SetHead } from './SettingsParts';
import { SetEmpty, SetGroup, SetSeg, SetTable, SetTd, SetTr } from './SettingsLayout';

const ALL = 'Semua';

function matches(reply: SavedReply, query: string): boolean {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return [reply.title, reply.content, reply.category, reply.shortcut].some((field) => field?.toLowerCase().includes(q));
}

function useQuickReplyList(replies: SavedReply[], category: string, search: string) {
    const categories = useMemo(() => [ALL, ...new Set(replies.map((r) => r.category).filter((c): c is string => Boolean(c)))], [replies]);
    const list = useMemo(() => replies.filter((r) => (category === ALL || r.category === category) && matches(r, search)), [replies, category, search]);
    return { categories, list };
}

/** Settings page for quick replies: a searchable table with edit and delete per row. */
export const QuickRepliesSettings: React.FC<{ embedded?: boolean }> = ({ embedded = false }) => {
    const [search, setSearch] = useState('');
    const [category, setCategory] = useState(ALL);
    const [editing, setEditing] = useState<SavedReply | null | undefined>(undefined);
    const [deleteId, setDeleteId] = useState<string | null>(null);
    const [resetOpen, setResetOpen] = useState(false);
    const { data: replies = [], isLoading } = useSavedReplies();
    const deleteMutation = useDeleteSavedReply();
    const resetMutation = useResetSavedReplies();
    const { categories, list } = useQuickReplyList(replies, category, search);

    const confirmDelete = async () => {
        if (deleteId) await deleteMutation.mutateAsync(deleteId);
        setDeleteId(null);
    };
    const confirmReset = async () => {
        await resetMutation.mutateAsync();
        setResetOpen(false);
    };

    return (
        <div>
            <SetHead
                title={embedded ? '' : 'Balasan cepat'}
                sub={<>Teks siap pakai untuk membalas tiket. Pakai lewat ikon petir di kotak balasan, atau ketik <code className="font-mono">/</code> di obrolan tiket.</>}
                actions={(
                    <>
                        <Button variant="subtle" onClick={() => setResetOpen(true)}>Kembalikan bawaan</Button>
                        <Button variant="primary" onClick={() => setEditing(null)}><Plus aria-hidden="true" />Tambah balasan</Button>
                    </>
                )}
            />
            <div className="qr-tools">
                <label className="queue-field" htmlFor="quick-reply-search">
                    <Search aria-hidden="true" />
                    <input id="quick-reply-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Cari judul, isi, atau pintasan" aria-label="Cari balasan cepat" />
                    {search && <button type="button" className="queue-field-clear" onClick={() => setSearch('')} aria-label="Hapus pencarian"><X aria-hidden="true" /></button>}
                </label>
                {categories.length > 2 && (
                    <SetSeg label="Kategori" value={category} options={categories.map((c) => ({ value: c, label: c }))} onChange={setCategory} />
                )}
            </div>
            <SetGroup flush>
                {isLoading ? <SetEmpty>Memuat balasan cepat…</SetEmpty>
                    : list.length === 0 ? (
                        <SetEmpty action={replies.length === 0 ? <Button variant="soft" size="sm" onClick={() => setEditing(null)}>Buat balasan pertama</Button> : undefined}>
                            {replies.length === 0 ? 'Belum ada balasan cepat. Simpan kalimat yang sering Anda pakai supaya membalas lebih cepat.' : 'Tidak ada balasan yang cocok.'}
                        </SetEmpty>
                    ) : (
                        <SetTable label="Daftar balasan cepat" cols="96px minmax(0, 1fr) 120px 64px" head={['Pintasan', 'Balasan', 'Kategori', '']}>
                            {list.map((reply) => (
                                <SetTr key={reply.id}>
                                    <SetTd label="Pintasan" className="mono">{reply.shortcut || '—'}</SetTd>
                                    <SetTd main><b>{reply.title}</b><small className="qr-preview">{reply.content}</small></SetTd>
                                    <SetTd label="Kategori">{reply.category || 'General'}</SetTd>
                                    <SetTd end>
                                        <button type="button" className="res-icon-btn" onClick={() => setEditing(reply)} aria-label={`Ubah ${reply.title}`}><Pencil aria-hidden="true" /></button>
                                        <button type="button" className="res-icon-btn" onClick={() => setDeleteId(reply.id)} aria-label={`Hapus ${reply.title}`}><Trash2 aria-hidden="true" /></button>
                                    </SetTd>
                                </SetTr>
                            ))}
                        </SetTable>
                    )}
            </SetGroup>

            <CannedResponseFormModal isOpen={editing !== undefined} onClose={() => setEditing(undefined)} initialData={editing ?? null} />
            <ConfirmDialog isOpen={deleteId !== null} onClose={() => setDeleteId(null)} onConfirm={() => void confirmDelete()} isLoading={deleteMutation.isPending}
                title="Hapus balasan cepat?" message="Balasan ini dihapus permanen dari akun Anda." confirmText="Hapus" cancelText="Batal" variant="danger" />
            <ConfirmDialog isOpen={resetOpen} onClose={() => setResetOpen(false)} onConfirm={() => void confirmReset()} isLoading={resetMutation.isPending}
                title="Kembalikan balasan bawaan?" message="Semua balasan Anda diganti dengan balasan bawaan (/hi, /info, /esc, /vendor, /done, /pwd)."
                confirmText="Kembalikan" cancelText="Batal" variant="warning" />
        </div>
    );
};
