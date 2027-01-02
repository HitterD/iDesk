import { useState } from 'react';
import { Check, ChevronDown, Settings, TriangleAlert } from 'lucide-react';
import { Command, CommandGroup, CommandItem, CommandList } from '@/components/ui/command';
import type { PermissionPreset } from '@/hooks/usePermissions';
import { cn } from '@/lib/utils';
import type { User } from '@/types/admin.types';
import { AccessPopover } from './AccessPopover';
import { DEFAULT_PRESET_NAME, pagesOf, presetsForRole } from './access-rules';
import { getRoleLabel } from './agent-types';
import { personLine } from './agent-utils';
import { OnlyThisRow, SavingBubble } from './RolePicker';

/** Pages named under a preset before the rest is only counted. */
const PAGES_SHOWN = 4;

const describePages = (preset: PermissionPreset): string => {
    const pages = pagesOf(preset);
    if (pages.length === 0) return preset.description ?? '';
    const rest = pages.length - PAGES_SHOWN;
    return pages.slice(0, PAGES_SHOWN).join(', ') + (rest > 0 ? `, +${rest} halaman` : '');
};

interface PresetPickerProps {
    user: User;
    presets: readonly PermissionPreset[];
    isSaving: boolean;
    /** Checked rows, when this row is one of them. */
    selectedCount: number;
    onChange: (preset: PermissionPreset) => void;
    onManagePresets: () => void;
}

/** One click saves: a preset does not log anyone out, and the toast can undo it. */
export function PresetPicker({ user, presets, isSaving, selectedCount, onChange, onManagePresets }: PresetPickerProps) {
    const [open, setOpen] = useState(false);
    if (isSaving) return <SavingBubble />;

    const options = presetsForRole(user.role, presets);
    const current = presets.find((p) => p.id === user.appliedPresetId);
    const isMismatch = current !== undefined && !options.includes(current);
    const name = user.appliedPresetName ?? 'Tanpa preset';
    /** What almost every row holds; only the exceptions get a box. */
    const isUsual = !isMismatch && (name === DEFAULT_PRESET_NAME[user.role] || !user.appliedPresetName);
    const pick = (preset: PermissionPreset) => {
        setOpen(false);
        if (preset.id !== user.appliedPresetId) onChange(preset);
    };

    return (
        <AccessPopover open={open} onOpenChange={setOpen} title="Ganti preset" person={personLine(user)}
            trigger={(
                <button type="button" className={cn('dash-bub is-btn mg-role-bub', isMismatch && 'is-warn', isUsual && 'is-quiet')} title={name}
                    aria-label={`Preset ${user.fullName}: ${name}${isMismatch ? ', tidak cocok dengan role' : ''}. Ganti`}>
                    {isMismatch && <TriangleAlert aria-hidden="true" />}
                    <span className="truncate">{name}</span>
                    <ChevronDown className="mg-caret" aria-hidden="true" />
                </button>
            )}>
            <OnlyThisRow user={user} selectedCount={selectedCount} />
            {isMismatch && (
                <p className="mg-access-note is-warn">
                    <TriangleAlert aria-hidden="true" />
                    <span>Preset “{name}” bukan untuk role {getRoleLabel(user.role)}, jadi halaman yang terbuka tidak sesuai. Pilih preset di bawah untuk membetulkannya.</span>
                </p>
            )}
            <Command label="Ganti preset" defaultValue={user.appliedPresetId ?? undefined} loop tabIndex={0} className="picker-command">
                <CommandList className="picker-list" aria-label="Pilihan preset">
                    <CommandGroup>
                        {options.map((preset) => {
                            const isCurrent = preset.id === user.appliedPresetId;
                            return (
                                <CommandItem key={preset.id} value={preset.id} data-checked={isCurrent} aria-checked={isCurrent}
                                    className="picker-option" onSelect={() => pick(preset)}>
                                    <span className="min-w-0 flex-1">
                                        <span className="block font-medium">
                                            {preset.name}
                                            {preset.name === DEFAULT_PRESET_NAME[user.role] && <span className="mg-access-tag">bawaan</span>}
                                        </span>
                                        <span className="picker-description block">{describePages(preset)}</span>
                                    </span>
                                    {isCurrent && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
                                </CommandItem>
                            );
                        })}
                    </CommandGroup>
                </CommandList>
            </Command>
            {options.length === 0 && <p className="mg-access-note"><span>Belum ada preset untuk role ini.</span></p>}
            <button type="button" className="mg-access-manage" onClick={() => { setOpen(false); onManagePresets(); }}>
                <Settings aria-hidden="true" />Manage Presets
            </button>
        </AccessPopover>
    );
}
