import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import api from '@/lib/api';
import { notePath, type TicketNote } from './types';
import type { NoteDocument } from './useNoteDocument';
import type { useNoteLease } from './useNoteLease';

interface Options {
    ticketId: string; userId: string;
    noteId: string | null; onCreated: (id: string) => void;
    title: string; savedTitle: string; setSavedTitle: (title: string) => void;
    doc: NoteDocument; lease: ReturnType<typeof useNoteLease>;
}

/**
 * Server writes for the workspace. A draft note is created lazily — on Simpan, first message,
 * first image or first invited member — so opening and leaving an empty draft creates nothing.
 */
export function useNotePersistence({ ticketId, userId, noteId, onCreated, title, savedTitle, setSavedTitle, doc, lease }: Options) {
    const client = useQueryClient();
    const [saving, setSaving] = useState(false);
    const idRef = useRef(noteId);
    useEffect(() => { if (noteId) idRef.current = noteId; }, [noteId]);
    const creating = useRef<Promise<string> | null>(null);

    const refresh = useCallback(() => Promise.all([
        client.invalidateQueries({ queryKey: ['private-ticket-notes', userId, ticketId] }),
        client.invalidateQueries({ queryKey: ['private-ticket-note', userId, ticketId] }),
    ]), [client, userId, ticketId]);

    const ensureNote = useCallback((memberIds: string[] = []): Promise<string> => {
        if (idRef.current) return Promise.resolve(notePath(ticketId, idRef.current));
        creating.current ??= api.post<TicketNote>(notePath(ticketId), { title: title.trim(), memberIds }).then(({ data }) => {
            idRef.current = data.id;
            setSavedTitle(data.title);
            doc.bindBaseVersion(data.contentVersion ?? 0);
            onCreated(data.id);
            void refresh();
            return notePath(ticketId, data.id);
        }).finally(() => { creating.current = null; });
        return creating.current;
    }, [ticketId, title, setSavedTitle, doc, onCreated, refresh]);

    const savingRef = useRef(false);
    /** Saves title and document; resolves false (with the reason shown) when anything failed. */
    const save = useCallback(async (): Promise<boolean> => {
        if (savingRef.current) return false;
        savingRef.current = true;
        setSaving(true);
        try {
            const wasDraft = !idRef.current;
            const docWasDirty = doc.dirty;
            const docWasEmpty = doc.isEmpty();
            const snapshot = doc.getJSON();
            const base = await ensureNote();
            const expectedVersion = doc.getBaseVersion();
            if (!wasDraft && title.trim() !== savedTitle) {
                const { data } = await api.patch<{ title: string }>(base, { title });
                setSavedTitle(data.title);
            }
            if (docWasDirty && !(wasDraft && docWasEmpty)) {
                const nextVersion = await lease.save(base, snapshot, expectedVersion);
                doc.markSaved(snapshot, nextVersion);
            } else if (wasDraft && docWasEmpty) {
                doc.markSaved(snapshot, 0);
            }
            await refresh();
            return true;
        } catch {
            toast.error('Catatan belum tersimpan. Periksa koneksi atau sesi edit, lalu coba lagi.');
            return false;
        } finally { savingRef.current = false; setSaving(false); }
    }, [ensureNote, title, savedTitle, setSavedTitle, doc, lease, refresh]);

    const invite = useCallback(async (userIds: string[]) => {
        if (!idRef.current) { await ensureNote(userIds); return; }
        await api.post(`${notePath(ticketId, idRef.current)}/members`, { userIds });
        await refresh();
    }, [ensureNote, ticketId, refresh]);

    const removeMember = useCallback(async (memberId: string) => {
        await api.delete(`${notePath(ticketId, idRef.current!)}/members/${memberId}`);
        await refresh();
    }, [ticketId, refresh]);

    const remove = useCallback(async () => {
        await api.delete(notePath(ticketId, idRef.current!));
        await refresh();
    }, [ticketId, refresh]);

    return { saving, ensureNote, save, invite, removeMember, remove, refresh, getNoteId: () => idRef.current };
}
