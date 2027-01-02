import { useState } from 'react';
import { Check, ChevronDown, ChevronUp, Route } from 'lucide-react';
import './request-guide.css';
import type { RequiredSigners, SignerPolicy, SignerRuleVersion } from './eformRules';
import { guideFor, type GuideKind } from './requestGuideConfig';

const storageKey = (userId: string) => `req-guide-open:${userId}`;

/** Remembered open/closed state; open by default, and still works when storage is blocked. */
function readOpen(userId: string): boolean {
    try { return localStorage.getItem(storageKey(userId)) !== 'false'; } catch { return true; }
}
function writeOpen(userId: string, open: boolean): void {
    try { localStorage.setItem(storageKey(userId), String(open)); } catch { /* storage unavailable: keep in memory only */ }
}

interface RequestGuidePanelProps {
    kind: GuideKind;
    userId: string;
    signerPolicy?: SignerPolicy;
    signerRuleVersion?: SignerRuleVersion | null;
    vpnRequired?: RequiredSigners | null;
}

/** "Alur & ketentuan": the steps and rules of one request kind, collapsible to a one-line summary. */
export function RequestGuidePanel({ kind, userId, signerPolicy, signerRuleVersion, vpnRequired }: RequestGuidePanelProps) {
    const guide = guideFor(kind, signerPolicy, signerRuleVersion, vpnRequired);
    const [open, setOpen] = useState(() => readOpen(userId));
    const toggle = () => setOpen((current) => { writeOpen(userId, !current); return !current; });
    const tone = kind === 'HARDWARE' ? 'hw' : 'ef';
    const bodyId = `req-guide-body-${kind}`;

    return (
        <section className={`gd gd--${tone}${open ? '' : ' is-closed'}`} aria-label="Alur dan ketentuan">
            <div className="gd-head">
                <span className="gd-ic"><Route aria-hidden="true" /></span>
                <div className="gd-ht">
                    <b>Alur &amp; ketentuan · {guide.label}</b>
                    {!open && <small>{guide.summary}</small>}
                </div>
                <button type="button" className="req-btn req-btn--sm req-btn--ghost" aria-expanded={open} aria-controls={bodyId} onClick={toggle}>
                    <span>{open ? 'Ciutkan' : 'Tampilkan'}</span>
                    {open ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
                </button>
            </div>
            <div id={bodyId} className="gd-body" hidden={!open}>
                {open && (<>
                    <ol className="gd-steps">
                        {guide.steps.map(({ icon: Icon, label, who }, index) => (
                            <li key={label}>
                                <span className="gd-dot"><Icon aria-hidden="true" /><em>{index + 1}</em></span>
                                <b>{label}</b>
                                <small>{who}</small>
                            </li>
                        ))}
                    </ol>
                    {guide.methods && guide.methods.length > 0 && (
                        <div className="gd-methods">
                            {guide.methods.map((method) => (
                                <div key={method.title} className="gd-method">
                                    <b>{method.title}</b>
                                    <p>{method.body}</p>
                                </div>
                            ))}
                        </div>
                    )}
                    <div className="gd-terms">
                        <b>Ketentuan</b>
                        <ul>{guide.terms.map((term) => <li key={term}><Check aria-hidden="true" /><span>{term}</span></li>)}</ul>
                    </div>
                </>)}
            </div>
        </section>
    );
}
