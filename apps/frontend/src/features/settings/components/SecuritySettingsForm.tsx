import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { useMutation } from '@tanstack/react-query';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import api from '../../../lib/api';
import { SetHead } from './SettingsParts';
import { SetGroup, SetLine } from './SettingsLayout';
import { SetSaveBar, useReportUnsaved } from './SettingsUnsaved';
import { PASSWORD_POLICY, RECOMMENDED_PASSWORD_LENGTH, getPasswordRequirements, translatePasswordPolicyError } from '@/lib/passwordPolicy';

interface SecurityFormValues {
    currentPassword: string;
    newPassword: string;
    confirmPassword: string;
}

/**
 * "Kuat" disediakan untuk password yang melewati panjang anjuran, bukan sekadar
 * memenuhi `minLength` — password 8 karakter yang sah tetap dilabeli "Sedang"
 * supaya indikator mendorong ke arah yang lebih aman tanpa menolaknya.
 */
const getPasswordStrength = (pwd: string): { level: number; label: string; color: string } => {
    if (!pwd) return { level: 0, label: '', color: '' };
    const hasLower = /[a-z]/.test(pwd);
    const hasUpper = /[A-Z]/.test(pwd);
    const hasDigit = /\d/.test(pwd);
    const meetsAll = pwd.length >= PASSWORD_POLICY.minLength && hasLower && hasUpper && hasDigit;
    if (pwd.length < PASSWORD_POLICY.minLength) return { level: 1, label: 'Lemah', color: 'var(--dash-red)' };
    if (!meetsAll || pwd.length < RECOMMENDED_PASSWORD_LENGTH) return { level: 2, label: 'Sedang', color: 'var(--dash-orange)' };
    return { level: 3, label: 'Kuat', color: 'var(--dash-green)' };
};

/**
 * A password change ends every refresh session, this device included
 * (AuthService.changePassword -> sessionService.invalidateUser), so say so plainly.
 */
export const PASSWORD_CHANGED_MESSAGE = 'Kata sandi diubah. Demi keamanan, semua perangkat termasuk yang ini akan diminta masuk lagi dengan kata sandi baru.';

/** Password field with a show/hide button. */
const PasswordInput = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(
    ({ invalid, className, ...props }, ref) => {
        const [visible, setVisible] = useState(false);
        return (
            <div className="set-pass">
                <input ref={ref} {...props} type={visible ? 'text' : 'password'} className={cn('mg-input', invalid && 'is-invalid', className)} />
                <button type="button" className="set-pass-toggle" onClick={() => setVisible((v) => !v)}
                    aria-label={visible ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'} aria-pressed={visible}>
                    {visible ? <EyeOff className="w-4 h-4" aria-hidden="true" /> : <Eye className="w-4 h-4" aria-hidden="true" />}
                </button>
            </div>
        );
    },
);
PasswordInput.displayName = 'PasswordInput';

export const SecuritySettingsForm: React.FC = () => {
    const { register, handleSubmit, reset, watch, formState: { errors, isDirty } } = useForm<SecurityFormValues>({
        defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
    });
    useReportUnsaved(isDirty);
    const newPassword = watch('newPassword');
    const passwordStrength = getPasswordStrength(newPassword || '');

    const mutation = useMutation({
        mutationFn: async (data: SecurityFormValues) => {
            const res = await api.post('/auth/change-password', {
                currentPassword: data.currentPassword,
                newPassword: data.newPassword,
            });
            return res.data;
        },
        onSuccess: () => {
            toast.success(PASSWORD_CHANGED_MESSAGE, { duration: 8000 });
            reset();
        },
        onError: (error: any) => {
            const raw: string = error.response?.data?.message || '';
            const friendly = typeof raw === 'string' ? translatePasswordPolicyError(raw) : null;
            const msg = friendly || (Array.isArray(raw) ? raw[0] : raw) || 'Gagal mengubah kata sandi';
            toast.error(msg as string);
        },
    });

    const onSubmit = (data: SecurityFormValues) => {
        mutation.mutate(data);
    };

    return (
        <div>
            <SetHead title="Keamanan" sub="Ganti kata sandi Anda. Setelah diganti, semua perangkat perlu masuk lagi." />
            <form onSubmit={handleSubmit(onSubmit)}>
                <SetGroup title="Ganti kata sandi">
                    <SetLine label="Kata sandi saat ini" htmlFor="sOld" error={errors.currentPassword?.message as string | undefined}>
                        <PasswordInput id="sOld" autoComplete="current-password" invalid={Boolean(errors.currentPassword)}
                            {...register('currentPassword', { required: 'Kata sandi saat ini wajib diisi' })} placeholder="Masukkan kata sandi lama Anda" />
                    </SetLine>
                    <SetLine label="Kata sandi baru" htmlFor="sNew" error={errors.newPassword?.message as string | undefined}
                        hint={newPassword ? `Kekuatan kata sandi: ${passwordStrength.label}` : `Minimal ${PASSWORD_POLICY.minLength} karakter, kombinasi huruf besar, huruf kecil, dan angka.`}>
                        <PasswordInput id="sNew" autoComplete="new-password" invalid={Boolean(errors.newPassword)}
                            {...register('newPassword', {
                                required: 'Kata sandi baru wajib diisi',
                                minLength: { value: PASSWORD_POLICY.minLength, message: `Kata sandi minimal ${PASSWORD_POLICY.minLength} karakter (disarankan ${RECOMMENDED_PASSWORD_LENGTH}+ agar lebih aman)` },
                                validate: (val: string) => {
                                    if (!/[a-z]/.test(val) || !/[A-Z]/.test(val) || !/\d/.test(val)) return 'Harus mengandung huruf besar, huruf kecil, dan angka.';
                                    return true;
                                }
                            })}
                            placeholder="Masukkan kata sandi baru" />
                        <div className="mg-strength" aria-hidden="true">
                            {[1, 2, 3].map((i) => <i key={i} style={i <= passwordStrength.level ? { background: passwordStrength.color } : undefined} />)}
                        </div>
                        {newPassword && (
                            <ul className="set-reqs">
                                {getPasswordRequirements(newPassword).map((r) => (
                                    <li key={r.label} className={r.met ? 'is-met' : undefined}><span aria-hidden="true">{r.met ? '✓' : '○'}</span> {r.label}</li>
                                ))}
                            </ul>
                        )}
                    </SetLine>
                    <SetLine label="Ulangi kata sandi baru" htmlFor="sNew2" error={errors.confirmPassword?.message as string | undefined}>
                        <PasswordInput id="sNew2" autoComplete="new-password" invalid={Boolean(errors.confirmPassword)}
                            {...register('confirmPassword', {
                                required: 'Harap konfirmasi kata sandi Anda',
                                validate: (val) => val === newPassword || 'Kata sandi tidak cocok'
                            })}
                            placeholder="Ulangi kata sandi baru" />
                    </SetLine>
                </SetGroup>
                <SetSaveBar isDirty={isDirty} saving={mutation.isPending} onCancel={() => reset()} saveLabel="Ganti kata sandi" />
            </form>
        </div>
    );
};
