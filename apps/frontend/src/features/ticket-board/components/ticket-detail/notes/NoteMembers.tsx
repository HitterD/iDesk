import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Lock, UserMinus, UserPlus, Users } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { ConfirmationDialog } from '@/components/ui/ConfirmationDialog';
import { notePath, type NoteUser } from './types';

const VISIBLE_AVATARS = 5;

interface Props {
    ticketId: string; userId: string; readonly: boolean;
    /** Current members; a draft note has only the viewer. */
    members: NoteUser[]; createdById: string;
    /** Adds members (a draft note is created first by the caller). */
    onInvite: (userIds: string[]) => Promise<unknown>;
    /** Absent on a draft: nobody to remove yet. */
    onRemove?: (memberId: string) => Promise<unknown>;
}

/** Compact member bar for the workspace header: avatars + count, popover to invite/remove. */
export function NoteMembers({ ticketId, userId, readonly, members, createdById, onInvite, onRemove }: Props) {
    const [open, setOpen] = useState(false);
    const [removing, setRemoving] = useState<NoteUser | null>(null);
    const isCreator = createdById === userId;
    const candidates = useQuery({ queryKey: ['private-note-candidates', userId, ticketId], enabled: open && !readonly,
        queryFn: async () => (await api.get<NoteUser[]>(`${notePath(ticketId)}/candidates`)).data, gcTime: 0 });
    const invitable = (candidates.data ?? []).filter(user => !members.some(member => member.id === user.id));
    const act = async (action: () => Promise<unknown>, failure: string) => {
        try { await action(); } catch { toast.error(failure); }
    };
    const shared = members.length > 1;
    return <>
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild><button type="button" className="ws-mem-bar" title="Kelola akses" aria-label={`Anggota catatan: ${memberSummary(members, userId)}`}>
                <span className="flex -space-x-2" aria-hidden="true">{members.slice(0, VISIBLE_AVATARS).map(member =>
                    <UserAvatar key={member.id} user={member} size="xs" className="h-6 w-6 rounded-full text-[9px] ring-2 ring-[hsl(var(--muted))]" />)}</span>
                <span>{shared ? `${members.length} anggota` : 'Pribadi'}</span>
                {shared ? <Users aria-hidden="true" /> : <Lock aria-hidden="true" />}<ChevronDown aria-hidden="true" />
            </button></PopoverTrigger>
            <PopoverContent align="end" className="w-80 p-0">
                <div className="border-b px-3 py-2">
                    <p className="text-xs font-semibold">Akses catatan</p>
                    <p className="text-[11.5px] text-muted-foreground">Anda otomatis ikut. Tanpa anggota lain, catatan menjadi pribadi.</p>
                </div>
                <ul className="max-h-48 overflow-y-auto py-1">{members.map(member => <li key={member.id} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                    <UserAvatar user={member} size="xs" className="h-6 w-6 rounded-full text-[10px]" />
                    <span className="min-w-0 flex-1 truncate">{member.fullName}{member.id === userId && ' (Anda)'}</span>
                    {member.id === createdById && <span className="text-[11px] text-muted-foreground">Pembuat</span>}
                    {!readonly && onRemove && isCreator && member.id !== userId && <button type="button" aria-label={`Keluarkan ${member.fullName}`} title="Keluarkan"
                        className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-destructive" onClick={() => setRemoving(member)}>
                        <UserMinus className="h-3.5 w-3.5" /></button>}
                </li>)}</ul>
                {!readonly && <div className="border-t py-1">
                    <p className="px-3 pt-1.5 text-[11px] font-medium text-muted-foreground">Undang staf yang menangani tiket</p>
                    {candidates.isLoading && <p className="px-3 py-2 text-xs text-muted-foreground">Memuat…</p>}
                    {!candidates.isLoading && invitable.length === 0 && <p className="px-3 py-2 text-xs text-muted-foreground">Semua staf yang bisa diundang sudah menjadi anggota.</p>}
                    <ul className="max-h-40 overflow-y-auto">{invitable.map(user => <li key={user.id}>
                        <button type="button" className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-muted"
                            onClick={() => void act(() => onInvite([user.id]), 'Anggota belum diundang.')}>
                            <UserAvatar user={user} size="xs" className="h-6 w-6 rounded-full text-[10px]" />
                            <span className="min-w-0 flex-1 truncate">{user.fullName}</span><UserPlus className="h-3.5 w-3.5 text-primary" aria-hidden="true" /></button>
                    </li>)}</ul>
                </div>}
            </PopoverContent>
        </Popover>
        <ConfirmationDialog isOpen={Boolean(removing)} variant="destructive" title="Keluarkan anggota?"
            description={`${removing?.fullName ?? ''} tidak akan bisa melihat catatan ini lagi.`}
            confirmText="Keluarkan" cancelText="Batal" onCancel={() => setRemoving(null)}
            onConfirm={() => { const member = removing; setRemoving(null); if (member && onRemove) void act(() => onRemove(member.id), 'Anggota belum dikeluarkan.'); }} />
    </>;
}

export function memberSummary(members: NoteUser[], userId: string): string {
    if (members.length <= 1) return 'Hanya Anda (catatan pribadi)';
    const others = members.filter(member => member.id !== userId).map(member => member.fullName);
    return `Anda dan ${others.slice(0, 2).join(', ')}${others.length > 2 ? ` +${others.length - 2} lainnya` : ''}`;
}
