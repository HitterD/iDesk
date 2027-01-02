import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { isVpn, PASSWORD_KEPT_LABEL, type AccessData } from './accessData';
import './access-data.css';

interface AccessDataFieldsProps {
    formType: string;
    value: AccessData;
    onChange: (value: AccessData) => void;
    /** The credentials are always asked for: no choice to give the access without them. */
    required?: boolean;
    /** A password was given before and may stay valid. A VPN always has this choice. */
    mayKeepPassword?: boolean;
    /** The password already given: shown as dots with "Ganti" instead of an open field. */
    givenPassword?: string;
}

/** IP Server, Username and Password. A VPN always has them; the other kinds can also be given without credentials. */
export function AccessDataFields({ formType, value, onChange, required = false, mayKeepPassword = false, givenPassword }: AccessDataFieldsProps) {
    const [shown, setShown] = useState(false);
    const [replacing, setReplacing] = useState(false);
    const vpn = isVpn(formType);
    const keepsGiven = Boolean(givenPassword) && !replacing && value.password === givenPassword;
    const set = (change: Partial<AccessData>) => onChange({ ...value, ...change });

    return (
        <>
            {!vpn && !required && (
                <div role="radiogroup" aria-label="Cara memberi akses" className="req-dialog__seg">
                    {([['CREDENTIALS', 'Dengan kredensial'], ['NO_CREDENTIALS', 'Tanpa kredensial']] as const).map(([mode, text]) => (
                        <button key={mode} type="button" role="radio" aria-checked={value.mode === mode} className={value.mode === mode ? 'is-on' : ''} onClick={() => set({ mode })}>{text}</button>
                    ))}
                </div>
            )}
            {value.mode === 'CREDENTIALS' && (
                <>
                    <div className="req-dialog__row access-row">
                        {formType !== 'EMAIL' && (
                            <label className="req-dialog__field"><span>{vpn ? 'IP Server' : 'Server (tidak wajib)'}</span><input aria-label={vpn ? 'IP Server' : 'Server'} autoComplete="off" maxLength={255} value={value.server} onChange={(e) => set({ server: e.target.value })} /></label>
                        )}
                        <label className="req-dialog__field"><span>Username</span><input aria-label="Username" autoComplete="off" maxLength={255} value={value.username} onChange={(e) => set({ username: e.target.value })} /></label>
                    </div>
                    <div className="req-dialog__field">
                        <span>Password</span>
                        <div className={`access-pw ${keepsGiven ? 'is-given' : ''}`}>
                            <input aria-label="Password" type={shown ? 'text' : 'password'} autoComplete="new-password" maxLength={255} disabled={value.passwordKept}
                                readOnly={keepsGiven} value={value.password} onChange={(e) => set({ password: e.target.value })} />
                            <button type="button" className="req-btn req-btn--ghost" disabled={value.passwordKept} aria-label={shown ? 'Sembunyikan password' : 'Tampilkan password'} onClick={() => setShown((v) => !v)}>
                                {shown ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                            </button>
                            {keepsGiven && <button type="button" className="req-btn req-btn--sm" aria-label="Ganti password" onClick={() => { setReplacing(true); setShown(false); set({ password: '' }); }}>Ganti</button>}
                        </div>
                        {(vpn || mayKeepPassword) && (
                            <label className="access-check">
                                <input type="checkbox" checked={value.passwordKept} onChange={(e) => { setShown(false); set({ passwordKept: e.target.checked, password: '' }); }} />{PASSWORD_KEPT_LABEL}
                            </label>
                        )}
                    </div>
                </>
            )}
        </>
    );
}
