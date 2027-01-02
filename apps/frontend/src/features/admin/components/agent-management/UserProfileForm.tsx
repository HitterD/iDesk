import { useEffect, useId, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import api from '@/lib/api';
import type { EformSignerMode, Site, User } from '@/types/admin.types';
import { EFORM_SIGNER_MODES, useEformSigners } from './eform-signers';
import { serverMessage } from './useAccessChange';

interface ProfileValues {
    fullName: string;
    email: string;
    employeeId: string;
    phoneNumber: string;
    jobTitle: string;
    departmentId: string;
    siteId: string;
    eformSignerMode: EformSignerMode;
}
type ProfileField = keyof ProfileValues;
interface Department {
    id: string;
    name: string;
}

const EMAIL_PATTERN = /^\S+@\S+\.\S+$/;
/** An empty value means "none" here. The server refuses '' as an id, and allows only one account with NIK ''. */
const NONE_AS_NULL: ReadonlySet<ProfileField> = new Set(['employeeId', 'departmentId', 'siteId']);

const toValues = (user: User): ProfileValues => ({
    fullName: user.fullName ?? '',
    email: user.email ?? '',
    employeeId: user.employeeId ?? '',
    phoneNumber: user.phoneNumber ?? '',
    jobTitle: user.jobTitle ?? '',
    departmentId: user.department?.id ?? '',
    siteId: user.site?.id ?? user.siteId ?? '',
    eformSignerMode: user.eformSignerMode ?? 'AUTO',
});
const changedFields = (from: ProfileValues, to: ProfileValues): ProfileField[] =>
    (Object.keys(from) as ProfileField[]).filter((field) => to[field].trim() !== from[field].trim());

interface UserProfileFormProps {
    user: User;
    sites: readonly Site[];
    onHasChanges: (hasChanges: boolean) => void;
    onCancel: () => void;
    onSaved: (saved: Partial<User>) => void;
}

/** The profile of one account, saved in one go. Role, preset and status are not here: each of those has its own confirmation. */
export function UserProfileForm({ user, sites, onHasChanges, onCancel, onSaved }: UserProfileFormProps) {
    const queryClient = useQueryClient();
    // What the form started from. A refreshed list must not count as a change the admin made.
    const [initial] = useState(() => toValues(user));
    const [values, setValues] = useState(initial);
    const set = (field: ProfileField) => (value: string) => setValues((prev) => ({ ...prev, [field]: value }));

    const { data: departments = [] } = useQuery<Department[]>({
        queryKey: ['departments'],
        queryFn: async () => (await api.get('/departments')).data,
    });
    const signers = useEformSigners({ mode: values.eformSignerMode, jobTitle: values.jobTitle, hasNik: Boolean(values.employeeId.trim()) });
    const signerId = useId();

    const changed = changedFields(initial, values);
    const hasChanges = changed.length > 0;
    useEffect(() => onHasChanges(hasChanges), [hasChanges, onHasChanges]);
    const nameError = values.fullName.trim() ? undefined : 'Nama wajib diisi';
    const emailError = EMAIL_PATTERN.test(values.email.trim()) ? undefined : 'Tulis email lengkap, contoh nama@contoh.id';

    const { mutate, isPending } = useMutation({
        mutationFn: () => api.patch(`/users/${user.id}`, Object.fromEntries(
            changed.map((field) => [field, values[field].trim() || (NONE_AS_NULL.has(field) ? null : '')]),
        )),
        onSuccess: async () => {
            await queryClient.invalidateQueries({ queryKey: ['users'] });
            toast.success(`Profil ${values.fullName.trim()} tersimpan.`);
            onSaved({
                fullName: values.fullName.trim(),
                email: values.email.trim(),
                employeeId: values.employeeId.trim(),
                phoneNumber: values.phoneNumber.trim(),
                jobTitle: values.jobTitle.trim(),
                eformSignerMode: values.eformSignerMode,
                department: departments.find(({ id }) => id === values.departmentId),
                site: sites.find(({ id }) => id === values.siteId),
            });
        },
        onError: (error) => toast.error(serverMessage(error) ?? 'Profil gagal disimpan. Coba lagi.'),
    });
    const canSave = hasChanges && !nameError && !emailError;
    const handleSubmit = (event: FormEvent) => {
        event.preventDefault();
        if (canSave && !isPending) mutate();
    };

    return (
        <form className="mg-u-form" onSubmit={handleSubmit} noValidate>
            <div className="mg-u-panel-body">
                <h3 className="mg-u-panel-h">Edit profil</h3>
                <TextField label="Nama" value={values.fullName} onChange={set('fullName')} error={nameError} />
                <TextField label="Email" type="email" value={values.email} onChange={set('email')} error={emailError} />
                <div className="mg-u-two">
                    <TextField label="NIK" value={values.employeeId} onChange={set('employeeId')} />
                    <TextField label="Telepon" type="tel" value={values.phoneNumber} onChange={set('phoneNumber')} />
                </div>
                <div className="mg-u-two">
                    <TextField label="Jabatan" value={values.jobTitle} onChange={set('jobTitle')} />
                    <SelectField label="Departemen" value={values.departmentId} onChange={set('departmentId')} none="Tanpa departemen"
                        current={user.department} options={departments.map(({ id, name }) => ({ value: id, label: name }))} />
                </div>
                <SelectField label="Site" value={values.siteId} onChange={set('siteId')} none="Tanpa site"
                    current={user.site && { id: user.site.id, name: `${user.site.code} · ${user.site.name}` }}
                    options={sites.map(({ id, code, name }) => ({ value: id, label: `${code} · ${name}` }))} />
                <SelectField label="TTD E-Form" value={values.eformSignerMode} onChange={set('eformSignerMode')} describedBy={signerId}
                    options={EFORM_SIGNER_MODES} />
                <p id={signerId} className="mg-u-form-hint"><b>{signers.result}.</b> {signers.why}</p>
            </div>
            <div className="mg-u-panel-foot">
                <span role="status">{hasChanges ? `${changed.length} isian diubah` : 'Belum ada perubahan'}</span>
                <Button type="button" variant="soft" onClick={onCancel} disabled={isPending}>Batal</Button>
                <Button type="submit" variant="primary" disabled={!canSave} loading={isPending}>Simpan</Button>
            </div>
        </form>
    );
}

interface FieldProps {
    label: string;
    value: string;
    onChange: (value: string) => void;
}

function TextField({ label, value, onChange, type = 'text', error }: FieldProps & { type?: 'text' | 'email' | 'tel'; error?: string }) {
    const id = useId();
    return (
        <div className="mg-u-field">
            <label htmlFor={id}>{label}</label>
            <input id={id} className="mg-u-select" type={type} value={value} autoComplete="off" onChange={(e) => onChange(e.target.value)}
                aria-invalid={Boolean(error) || undefined} aria-describedby={error && `${id}-error`} />
            {error && <em id={`${id}-error`}>{error}</em>}
        </div>
    );
}

interface SelectFieldProps extends FieldProps {
    options: ReadonlyArray<{ value: string; label: string }>;
    /** Label of the empty choice. */
    none?: string;
    /** What the account has now, kept as a choice while the options load or when it is no longer offered. */
    current?: { id: string; name: string };
    describedBy?: string;
}

function SelectField({ label, value, onChange, options, none, current, describedBy }: SelectFieldProps) {
    const id = useId();
    const isCurrentListed = !current || options.some((option) => option.value === current.id);
    return (
        <div className="mg-u-field">
            <label htmlFor={id}>{label}</label>
            <select id={id} className="mg-u-select" value={value} aria-describedby={describedBy} onChange={(e) => onChange(e.target.value)}>
                {none && <option value="">{none}</option>}
                {!isCurrentListed && <option value={current.id}>{current.name}</option>}
                {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
        </div>
    );
}
