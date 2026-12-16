import React, { useState } from 'react';
import { AtSign, X } from 'lucide-react';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { filterMembers, type MentionUser } from './MentionPicker';
import { MAX_FORWARD_MENTIONS } from './forwardMessage';

const SUGGESTION_LIMIT = 6;

interface ForwardMentionPickerProps {
    people: MentionUser[];
    picked: MentionUser[];
    isLoading: boolean;
    onChange: (next: MentionUser[]) => void;
}

/** "Sebut orang": pick people of the target tickets to @mention, so they are notified there. */
export const ForwardMentionPicker: React.FC<ForwardMentionPickerProps> = ({ people, picked, isLoading, onChange }) => {
    const [query, setQuery] = useState('');
    const pickedIds = new Set(picked.map((user) => user.id));
    const suggestions = query.trim()
        ? filterMembers(people.filter((user) => !pickedIds.has(user.id)), query.trim()).slice(0, SUGGESTION_LIMIT)
        : [];
    const full = picked.length >= MAX_FORWARD_MENTIONS;

    const add = (user: MentionUser) => {
        onChange([...picked, user]);
        setQuery('');
    };

    return (
        <div className="forward-mention">
            <div className="forward-mention-box">
                <AtSign aria-hidden="true" />
                {picked.map((user) => (
                    <span key={user.id} className="forward-mention-chip">
                        {user.fullName}
                        <button type="button" aria-label={`Batal sebut ${user.fullName}`} onClick={() => onChange(picked.filter((u) => u.id !== user.id))}>
                            <X aria-hidden="true" />
                        </button>
                    </span>
                ))}
                <input
                    type="text"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder={picked.length === 0 ? 'Sebut orang di tiket tujuan (opsional)' : ''}
                    aria-label="Sebut orang di tiket tujuan"
                    autoComplete="off"
                    disabled={full}
                />
            </div>
            {query.trim() && (
                <ul className="forward-mention-list" aria-label="Orang yang bisa disebut">
                    {isLoading && <li className="forward-empty">Memuat orang…</li>}
                    {!isLoading && suggestions.length === 0 && <li className="forward-empty">Tidak ada orang yang cocok di tiket tujuan.</li>}
                    {suggestions.map((user) => (
                        <li key={user.id}>
                            <button type="button" className="forward-item" aria-label={`Sebut ${user.fullName}`} onClick={() => add(user)}>
                                <UserAvatar user={user} size="xs" className="h-6 w-6 rounded-full text-[10px]" />
                                <span className="forward-item-t">{user.fullName}</span>
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
};
