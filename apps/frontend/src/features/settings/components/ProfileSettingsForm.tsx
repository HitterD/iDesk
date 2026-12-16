import React, { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Camera, Mail, Flag } from 'lucide-react';
import { toast } from 'sonner';
import api from '../../../lib/api';
import { useAuth } from '../../../stores/useAuth';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { SetHead } from './SettingsParts';
import { SetGroup, SetLine } from './SettingsLayout';
import { SetSaveBar, useReportUnsaved } from './SettingsUnsaved';
import { Button } from '@/components/ui/button';
import { validateImageFile, FILE_SIZE_LIMITS } from '@/lib/file-validation';
import { ChangeEmailDialog } from './ChangeEmailDialog';
import type { TicketPrefill } from '@/features/client/pages/BentoCreateTicketPage';

interface Department {
    id: string;
    name: string;
    code: string;
}

export interface ProfileUser {
    fullName?: string;
    email?: string;
    role?: string;
    employeeId?: string | null;
    jobTitle?: string | null;
    phoneNumber?: string | null;
    departmentId?: string | null;
}

/**
 * Only the fields PATCH /users/me accepts (UpdateProfileDto). Email changes through
 * ChangeEmailDialog. For accounts linked to HRIS (they have a NIK) the backend refuses
 * name, department and job title changes, so those are shown as text and never sent.
 */
interface ProfileFormValues {
    fullName: string;
    jobTitle: string;
    phoneNumber: string;
    departmentId: string;
}

const toFormValues = (user: ProfileUser | null | undefined): ProfileFormValues => ({
    fullName: user?.fullName || '',
    jobTitle: user?.jobTitle || '',
    phoneNumber: user?.phoneNumber || '',
    departmentId: user?.departmentId || '',
});

const departmentLabel = (departments: Department[] | undefined, id: string | null | undefined) => {
    const dept = departments?.find((d) => d.id === id);
    return dept ? `${dept.name} (${dept.code})` : '';
};

/** Ticket text for "Laporkan data salah": what HRIS has now, and room for the correct data. */
export function buildWrongDataReport(user: ProfileUser, department: string): TicketPrefill {
    const lines = [
        'Data saya di iDesk tidak sesuai. Mohon diperbaiki.',
        '',
        'Data saat ini:',
        `- NIK: ${user.employeeId || '-'}`,
        `- Nama: ${user.fullName || '-'}`,
        `- Departemen: ${department || '-'}`,
        `- Jabatan: ${user.jobTitle || '-'}`,
        '',
        'Data yang benar:',
        '- ',
    ];
    return { title: `Perbaikan data profil: ${user.fullName || ''} (NIK ${user.employeeId || '-'})`.trim(), description: lines.join('\n'), category: 'GENERAL' };
}

const ReadonlyValue: React.FC<{ id: string; value: string; empty: string }> = ({ id, value, empty }) => (
    <p id={id} className={value ? 'set-value' : 'set-value is-empty'}>{value || empty}</p>
);

const useAvatarUpload = () => {
    const queryClient = useQueryClient();
    const { updateUser } = useAuth();
    return useMutation({
        mutationFn: async (file: File) => {
            const formData = new FormData();
            formData.append('file', file);
            return (await api.post('/users/avatar', formData)).data;
        },
        onSuccess: (updatedUser) => {
            toast.success('Foto profil diperbarui');
            queryClient.invalidateQueries({ queryKey: ['auth-user'] });
            updateUser(updatedUser);
        },
        onError: () => toast.error('Gagal mengunggah foto profil'),
    });
};

const ProfileIdentity: React.FC<{ user: ProfileUser | null | undefined }> = ({ user }) => {
    const avatarInputRef = React.useRef<HTMLInputElement>(null);
    const upload = useAvatarUpload();
    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const validation = validateImageFile(file, FILE_SIZE_LIMITS.AVATAR);
        if (!validation.valid) {
            toast.error(validation.error);
            e.target.value = '';
            return;
        }
        upload.mutate(file);
    };
    return (
        <div className="set-ident">
            <button type="button" className="set-avatar" onClick={() => avatarInputRef.current?.click()} aria-label="Ubah foto profil" disabled={upload.isPending}>
                <UserAvatar useCurrentUser size="lg" showFallbackIcon />
                <span className="set-avatar-ov" aria-hidden="true">{upload.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />}</span>
            </button>
            <input type="file" ref={avatarInputRef} className="hidden" accept="image/*" onChange={handleFileChange} />
            <div className="min-w-0">
                <b className="truncate">{user?.fullName}</b>
                <small className="truncate">{user?.email} · {user?.role?.replace(/_/g, ' ')}</small>
                <small>Klik foto untuk menggantinya.</small>
            </div>
        </div>
    );
};

const useProfileSave = (isHrisLinked: boolean, onSaved: (values: ProfileFormValues) => void) => {
    const queryClient = useQueryClient();
    const { updateUser } = useAuth();
    return useMutation({
        mutationFn: async (data: ProfileFormValues) => {
            const body = isHrisLinked ? { phoneNumber: data.phoneNumber } : data;
            return (await api.patch('/users/me', body)).data;
        },
        onSuccess: (updatedUser, values) => {
            toast.success('Profil tersimpan');
            queryClient.invalidateQueries({ queryKey: ['auth-user'] });
            updateUser(updatedUser);
            onSaved(values);
        },
        onError: (error: { response?: { data?: { message?: unknown } } }) => {
            const message = error.response?.data?.message;
            toast.error(typeof message === 'string' ? message : 'Gagal menyimpan profil');
        },
    });
};

export const ProfileSettingsForm: React.FC<{ user: ProfileUser | null | undefined }> = ({ user }) => {
    const navigate = useNavigate();
    const [emailDialogOpen, setEmailDialogOpen] = useState(false);
    const isHrisLinked = Boolean(user?.employeeId);
    const { register, handleSubmit, reset, formState: { isDirty } } = useForm<ProfileFormValues>({ defaultValues: toFormValues(user) });
    useReportUnsaved(isDirty);

    useEffect(() => { if (user) reset(toFormValues(user)); }, [user, reset]);

    const { data: departments } = useQuery<Department[]>({
        queryKey: ['departments'],
        queryFn: async () => (await api.get('/departments')).data,
    });
    const mutation = useProfileSave(isHrisLinked, (values) => reset(values));
    const departmentText = departmentLabel(departments, user?.departmentId);

    const reportWrongData = () => {
        if (!user) return;
        navigate('/tickets/create?type=service', { state: { prefill: buildWrongDataReport(user, departmentText) } });
    };

    return (
        <div>
            <SetHead
                title="Profil"
                sub={isHrisLinked
                    ? 'Nama, departemen, dan jabatan mengikuti data HRIS dan hanya bisa diubah admin. Foto dan nomor telepon bisa Anda ubah sendiri.'
                    : 'Perbarui data diri Anda.'}
                actions={isHrisLinked ? <Button type="button" variant="soft" onClick={reportWrongData}><Flag aria-hidden="true" />Laporkan data salah</Button> : undefined}
            />
            <ProfileIdentity user={user} />

            <form onSubmit={handleSubmit((data) => mutation.mutate(data))}>
                <SetGroup title="Data karyawan">
                    <SetLine label="NIK" hint={isHrisLinked ? undefined : 'Akun ini belum terhubung ke HRIS, jadi datanya diisi manual.'}>
                        <ReadonlyValue id="pNip" value={user?.employeeId || ''} empty="Belum terhubung ke HRIS" />
                    </SetLine>
                    <SetLine label="Nama lengkap" htmlFor={isHrisLinked ? undefined : 'pName'}>
                        {isHrisLinked
                            ? <ReadonlyValue id="pName" value={user?.fullName || ''} empty="Belum diisi" />
                            : <input id="pName" className="mg-input" autoComplete="name" {...register('fullName')} />}
                    </SetLine>
                    <SetLine label="Departemen" htmlFor={isHrisLinked ? undefined : 'pDept'}>
                        {isHrisLinked
                            ? <ReadonlyValue id="pDept" value={departmentText} empty="Belum diisi" />
                            : (
                                <select id="pDept" className="mg-input" {...register('departmentId')}>
                                    <option value="">Pilih departemen</option>
                                    {departments?.map((dept) => <option key={dept.id} value={dept.id}>{dept.name} ({dept.code})</option>)}
                                </select>
                            )}
                    </SetLine>
                    <SetLine label="Jabatan" htmlFor={isHrisLinked ? undefined : 'pTitle'}>
                        {isHrisLinked
                            ? <ReadonlyValue id="pTitle" value={user?.jobTitle || ''} empty="Belum diisi" />
                            : <input id="pTitle" className="mg-input" {...register('jobTitle')} placeholder="mis. Senior Developer" />}
                    </SetLine>
                </SetGroup>
                <SetGroup title="Kontak">
                    <SetLine label="Email" hint="Mengubah email perlu kata sandi Anda.">
                        <div className="set-inline">
                            <ReadonlyValue id="pMail" value={user?.email || ''} empty="Belum ada email" />
                            <Button type="button" variant="soft" onClick={() => setEmailDialogOpen(true)}><Mail aria-hidden="true" />Ubah email</Button>
                        </div>
                    </SetLine>
                    <SetLine label="Nomor telepon" htmlFor="pPhone">
                        <input id="pPhone" type="tel" autoComplete="tel" className="mg-input" {...register('phoneNumber')} placeholder="mis. +62 812 3456 7890" />
                    </SetLine>
                </SetGroup>
                <SetSaveBar isDirty={isDirty} saving={mutation.isPending} onCancel={() => reset()} saveLabel="Simpan profil" />
            </form>
            <ChangeEmailDialog open={emailDialogOpen} onOpenChange={setEmailDialogOpen} currentEmail={user?.email || ''} />
        </div>
    );
};
