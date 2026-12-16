import React from 'react';
import { cn } from '@/lib/utils';
import { MgSwitch } from '@/components/management/MgmtParts';
import './settings.css';

/**
 * Shared building blocks for every Settings page: a titled group (flat card with thin
 * row lines), label/value lines, a plain table, a status dot and a quiet empty state.
 */

interface SetGroupProps {
    title?: React.ReactNode;
    sub?: React.ReactNode;
    actions?: React.ReactNode;
    id?: string;
    /** Render children straight into the card (tables) instead of as rows. */
    flush?: boolean;
    className?: string;
    children: React.ReactNode;
}

export const SetGroup: React.FC<SetGroupProps> = ({ title, sub, actions, id, flush, className, children }) => (
    <section className={cn('set-group', className)} id={id} aria-label={typeof title === 'string' ? title : undefined}>
        {(title || actions) && (
            <div className="set-group-head">
                <div className="min-w-0">
                    {title && <h3 className="set-group-title">{title}</h3>}
                    {sub && <p className="set-group-sub">{sub}</p>}
                </div>
                {actions && <div className="set-group-acts">{actions}</div>}
            </div>
        )}
        <div className={cn('set-card', flush ? 'is-flush' : 'set-dl')}>{children}</div>
    </section>
);

interface SetLineProps {
    label: React.ReactNode;
    htmlFor?: string;
    /** Short explanation under the label. */
    sub?: React.ReactNode;
    /** Help or error under the control. */
    hint?: React.ReactNode;
    error?: React.ReactNode;
    /** Control sits at the right edge (switches, small buttons). */
    end?: boolean;
    /** Control takes the whole row width under the label (long text, editors). */
    wide?: boolean;
    className?: string;
    children?: React.ReactNode;
}

export const SetLine: React.FC<SetLineProps> = ({ label, htmlFor, sub, hint, error, end, wide, className, children }) => (
    <div className={cn('set-dl-row', end && 'is-end', wide && 'is-wide', className)}>
        <div className="set-dl-key">
            {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span className="set-dl-label">{label}</span>}
            {sub && <small>{sub}</small>}
        </div>
        <div className="set-dl-value">
            {children}
            {error ? <span className="set-err" role="alert">{error}</span> : hint ? <span className="mg-hint">{hint}</span> : null}
        </div>
    </div>
);

interface SetSwitchLineProps {
    label: string;
    sub?: React.ReactNode;
    checked: boolean;
    onChange: (value: boolean) => void;
    disabled?: boolean;
}

export const SetSwitchLine: React.FC<SetSwitchLineProps> = ({ label, sub, checked, onChange, disabled }) => (
    <SetLine label={label} sub={sub} end>
        <MgSwitch checked={checked} onChange={onChange} disabled={disabled} label={label} />
    </SetLine>
);

/** Plain table. `cols` is a CSS grid template; each cell can carry a mobile label. */
export const SetTable: React.FC<{ cols: string; head: React.ReactNode[]; label: string; children: React.ReactNode; className?: string }> = ({ cols, head, label, children, className }) => (
    <div className={cn('set-table', className)} role="table" aria-label={label} style={{ '--set-cols': cols } as React.CSSProperties}>
        <div className="set-tr set-thead" role="row">
            {head.map((cell, i) => <span key={i} role="columnheader" className="set-td">{cell}</span>)}
        </div>
        {children}
    </div>
);

export const SetTr: React.FC<{ children: React.ReactNode; className?: string; muted?: boolean }> = ({ children, className, muted }) => (
    <div className={cn('set-tr', muted && 'is-muted', className)} role="row">{children}</div>
);

export const SetTd: React.FC<{ label?: string; children?: React.ReactNode; className?: string; main?: boolean; end?: boolean }> = ({ label, children, className, main, end }) => (
    <div className={cn('set-td', main && 'is-main', end && 'is-end', className)} role={main ? 'rowheader' : 'cell'} data-label={label}>{children}</div>
);

export type SetTone = 'green' | 'orange' | 'red' | 'gray' | 'blue';

/** Small coloured dot with a word, in place of loud badges. */
export const SetStatus: React.FC<{ tone: SetTone; children: React.ReactNode }> = ({ tone, children }) => (
    <span className="set-status">
        <span className="dash-pdot" style={{ '--c': `var(--dash-${tone})` } as React.CSSProperties} aria-hidden="true" />
        {children}
    </span>
);

/** Quiet empty state: one sentence and at most one action. */
export const SetEmpty: React.FC<{ children: React.ReactNode; action?: React.ReactNode }> = ({ children, action }) => (
    <div className="set-empty"><p>{children}</p>{action}</div>
);

/** One line of small facts separated by thin dots, in place of stat cards. */
export const SetFacts: React.FC<{ items: React.ReactNode[] }> = ({ items }) => (
    <p className="set-facts">{items.map((item, i) => <span key={i}>{item}</span>)}</p>
);

interface SetSegProps<T extends string> {
    value: T;
    options: readonly { value: T; label: string }[];
    onChange: (value: T) => void;
    label: string;
    disabled?: boolean;
}

/** Small segmented choice for two to four options. */
export function SetSeg<T extends string>({ value, options, onChange, label, disabled }: SetSegProps<T>) {
    return (
        <div className="set-seg" role="radiogroup" aria-label={label}>
            {options.map((opt) => (
                <button key={opt.value} type="button" role="radio" aria-checked={value === opt.value} disabled={disabled} onClick={() => onChange(opt.value)}>
                    {opt.label}
                </button>
            ))}
        </div>
    );
}

interface SetChecksProps {
    label: string;
    options: readonly { value: string; label: string; desc?: string }[];
    value: string[];
    onToggle: (value: string) => void;
    /** One option per row, with its description (longer choices). */
    stacked?: boolean;
}

/** A group of plain checkboxes for picking several options. */
export const SetChecks: React.FC<SetChecksProps> = ({ label, options, value, onToggle, stacked }) => (
    <div className={cn('set-checks', stacked && 'is-stacked')} role="group" aria-label={label}>
        {options.map((o) => (
            <label key={o.value} className="set-check">
                <input type="checkbox" className="mg-check" checked={value.includes(o.value)} onChange={() => onToggle(o.value)} />
                <span>
                    {o.label}
                    {stacked && o.desc && <small>{o.desc}</small>}
                </span>
            </label>
        ))}
    </div>
);
