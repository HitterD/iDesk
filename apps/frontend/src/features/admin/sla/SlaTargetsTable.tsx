import React from 'react';
import { Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { SlaDurationField } from './SlaDurationField';
import { DEFAULT_PRIORITIES, draftMinutes, priorityMeta, type RowDraft, type RowErrors, type SlaConfig } from './slaModel';

interface RowProps {
    config: SlaConfig;
    draft: RowDraft;
    errors: RowErrors;
    changed: boolean;
    workMinutesPerDay: number;
    onChange: (draft: RowDraft) => void;
    onDelete: () => void;
}

export const SlaCountingSelect: React.FC<{ id: string; value: boolean; onChange: (v: boolean) => void }> = ({ id, value, onChange }) => (
    <div className="sla-count">
        <span className="sla-cell-label" aria-hidden="true">Cara hitung</span>
        <select id={id} className="mg-input" value={value ? 'work' : 'always'} onChange={(e) => onChange(e.target.value === 'work')} aria-label="Cara hitung">
            <option value="work">Jam kerja</option>
            <option value="always">24/7</option>
        </select>
    </div>
);

const SlaRow: React.FC<RowProps> = ({ config, draft, errors, changed, workMinutesPerDay, onChange, onDelete }) => {
    const meta = priorityMeta(config.priority);
    const minutes = draftMinutes(draft, workMinutesPerDay);
    const isDefault = (DEFAULT_PRIORITIES as readonly string[]).includes(config.priority);
    const key = config.priority.toLowerCase();
    return (
        <div className={cn('sla-row', changed && 'is-changed')} role="row">
            <div className="sla-prio" role="rowheader">
                <i className="dash-pdot" style={{ '--c': meta.hue } as React.CSSProperties} aria-hidden="true" />
                <div className="min-w-0">
                    <b>{meta.label}</b>
                    {changed && <small>Belum disimpan</small>}
                </div>
            </div>
            <div role="cell"><SlaDurationField id={`sla-${key}-resp`} label="Respon awal" value={draft.response} minutes={minutes.response}
                businessHoursOnly={draft.businessHoursOnly} error={errors.response} onChange={(response) => onChange({ ...draft, response })} /></div>
            <div role="cell"><SlaDurationField id={`sla-${key}-res`} label="Penyelesaian" value={draft.resolution} minutes={minutes.resolution}
                businessHoursOnly={draft.businessHoursOnly} error={errors.resolution} onChange={(resolution) => onChange({ ...draft, resolution })} /></div>
            <div role="cell"><SlaCountingSelect id={`sla-${key}-count`} value={draft.businessHoursOnly} onChange={(businessHoursOnly) => onChange({ ...draft, businessHoursOnly })} /></div>
            <div role="cell" className="sla-acts">
                {!isDefault && (
                    <button type="button" className="res-icon-btn is-danger" onClick={onDelete} aria-label={`Hapus prioritas ${meta.label}`} title="Hapus prioritas">
                        <Trash2 aria-hidden="true" />
                    </button>
                )}
            </div>
        </div>
    );
};

interface TableProps {
    configs: SlaConfig[];
    drafts: Record<string, RowDraft>;
    errors: Record<string, RowErrors>;
    changed: Record<string, boolean>;
    workMinutesPerDay: number;
    onChange: (id: string, draft: RowDraft) => void;
    onDelete: (config: SlaConfig) => void;
    footer?: React.ReactNode;
}

export const SlaTargetsTable: React.FC<TableProps> = ({ configs, drafts, errors, changed, workMinutesPerDay, onChange, onDelete, footer }) => (
    <div className="set-card sla-table" role="table" aria-label="Target SLA per prioritas">
        <div className="sla-thead" role="row">
            <span role="columnheader">Prioritas</span>
            <span role="columnheader">Respon awal</span>
            <span role="columnheader">Penyelesaian</span>
            <span role="columnheader">Cara hitung</span>
            <span role="columnheader"><span className="sr-only">Aksi</span></span>
        </div>
        {configs.map((config) => drafts[config.id] && (
            <SlaRow key={config.id} config={config} draft={drafts[config.id]} errors={errors[config.id] ?? {}} changed={!!changed[config.id]}
                workMinutesPerDay={workMinutesPerDay} onChange={(d) => onChange(config.id, d)} onDelete={() => onDelete(config)} />
        ))}
        {footer}
    </div>
);
