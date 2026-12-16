import React, { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { User, Mail, Phone, Building, Lock, Save, Camera, Palette, Moon, Sun, Volume2, Bell, PenLine } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { useAuth } from '@/stores/useAuth';
import { ChangeEmailDialog } from '../../settings/components/ChangeEmailDialog';
import { SoundSettingsPage } from '../../settings/pages/SoundSettingsPage';
import { NotificationSettings } from '../../settings/components/NotificationSettings';
import { MySignatureSettings } from '../../settings/components/MySignatureSettings';
import { PASSWORD_POLICY, getPasswordRequirements, translatePasswordPolicyError, validatePasswordLocal, passwordPolicyMessage } from '@/lib/passwordPolicy';
import { useTheme } from '@/components/theme-provider';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { cn } from '@/lib/utils';

interface UserProfile {
    id: string;
    email: string;
    fullName: string;
    phoneNumber?: string;
    jobTitle?: string;
    employeeId?: string | null;
    department?: { id: string; name: string };
    avatarUrl?: string;
}

export const ClientProfilePage: React.FC = () => {
    const { user, updateUser } = useAuth();
    const queryClient = useQueryClient();
    const { theme, setTheme } = useTheme();
    const [searchParams, setSearchParams] = useSearchParams();
    const queryTab = searchParams.get('tab') as 'profile' | 'password' | 'appearance' | 'sounds' | 'notifications' | 'signature' | 'telegram' | null;
    const [activeTab, setActiveTab] = useState<'profile' | 'password' | 'appearance' | 'sounds' | 'notifications' | 'signature'>(
        (queryTab && ['profile', 'password', 'appearance', 'sounds', 'notifications', 'signature'].includes(queryTab as any)) ? (queryTab as any) : 'profile'
    );

    useEffect(() => {
        if (queryTab && ['profile', 'password', 'appearance', 'sounds', 'notifications', 'signature'].includes(queryTab as any)) {
            setActiveTab(queryTab as 'profile' | 'password' | 'appearance' | 'sounds' | 'notifications' | 'signature');
        } else if (queryTab === 'telegram') {
            setActiveTab('profile');
            setSearchParams({ tab: 'profile' });
        }
    }, [queryTab, setSearchParams]);

    const handleTabSelect = (tab: typeof activeTab) => {
        setActiveTab(tab);
        setSearchParams({ tab });
    };

    const avatarInputRef = useRef<HTMLInputElement>(null);
    const [emailDialogOpen, setEmailDialogOpen] = useState(false);

    // Profile form
    const [profileForm, setProfileForm] = useState({
        fullName: '',
        phoneNumber: '',
        jobTitle: '',
    });

    // Password form
    const [passwordForm, setPasswordForm] = useState({
        currentPassword: '',
        newPassword: '',
        confirmPassword: '',
    });

    // Fetch profile
    const { data: profile } = useQuery<UserProfile>({
        queryKey: ['my-profile'],
        queryFn: async () => {
            const res = await api.get('/users/me');
            return res.data;
        },
    });

    useEffect(() => {
        if (profile) {
            setProfileForm({
                fullName: profile.fullName || '',
                phoneNumber: profile.phoneNumber || '',
                jobTitle: profile.jobTitle || '',
            });
        }
    }, [profile]);

    // Update profile mutation
    const updateProfileMutation = useMutation({
        mutationFn: async (data: typeof profileForm) => {
            // HRIS-linked accounts may only change their phone; name and job title are set by an admin.
            const body = profile?.employeeId ? { phoneNumber: data.phoneNumber } : data;
            const res = await api.patch('/users/me', body);
            return res.data;
        },
        onSuccess: (data) => {
            toast.success('Profil berhasil diperbarui');
            queryClient.invalidateQueries({ queryKey: ['my-profile'] });
            updateUser(data);
        },
        onError: (error: { response?: { data?: { message?: unknown } } }) => {
            const message = error?.response?.data?.message;
            toast.error(typeof message === 'string' ? message : 'Gagal memperbarui profil');
        },
    });
    const isHrisLinked = Boolean(profile?.employeeId);
    const lockedInputClass = 'cursor-not-allowed bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300';

    // Upload avatar mutation
    const uploadAvatarMutation = useMutation({
        mutationFn: async (file: File) => {
            const formData = new FormData();
            formData.append('file', file);
            const res = await api.post('/users/avatar', formData);
            return res.data;
        },
        onSuccess: (data) => {
            toast.success('Foto profil berhasil diperbarui');
            queryClient.invalidateQueries({ queryKey: ['my-profile'] });
            updateUser(data);
        },
        onError: () => {
            toast.error('Gagal mengunggah foto profil');
        },
    });

    const handleAvatarClick = () => {
        avatarInputRef.current?.click();
    };

    const handleAvatarChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (file) {
            uploadAvatarMutation.mutate(file);
        }
    };

    // Change password mutation
    const changePasswordMutation = useMutation({
        mutationFn: async (data: { currentPassword: string; newPassword: string }) => {
            const res = await api.post('/users/change-password', data);
            return res.data;
        },
        onSuccess: () => {
            toast.success('Password berhasil diubah');
            setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
        },
        onError: (error: any) => {
            const raw: string = error.response?.data?.message || '';
            const friendly = typeof raw === 'string' ? translatePasswordPolicyError(raw) : null;
            const msg = friendly || (Array.isArray(raw) ? raw[0] : raw) || 'Gagal mengubah password';
            toast.error(msg as string);
        },
    });

    const handleProfileSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        updateProfileMutation.mutate(profileForm);
    };

    const handlePasswordSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (passwordForm.newPassword !== passwordForm.confirmPassword) {
            toast.error('Konfirmasi password tidak cocok');
            return;
        }
        const local = validatePasswordLocal(passwordForm.newPassword);
        if (!local.valid && local.reason) {
            toast.error(passwordPolicyMessage(local.reason));
            return;
        }
        changePasswordMutation.mutate({
            currentPassword: passwordForm.currentPassword,
            newPassword: passwordForm.newPassword,
        });
    };

    return (
        <div className={cn("mx-auto space-y-6 transition-[max-width] duration-200", activeTab === 'notifications' ? "max-w-4xl" : "max-w-2xl")}>
            {/* Header */}
            <div>
                <h1 className="text-2xl font-bold text-slate-800 dark:text-white">Pengaturan Profil</h1>
                <p className="text-slate-500 dark:text-slate-400 text-sm">Kelola pengaturan akun Anda</p>
            </div>

            {/* Profile Card */}
            <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-6">
                <div className="flex items-center gap-4 mb-6">
                    <div
                        className="relative group cursor-pointer rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                        onClick={handleAvatarClick}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                handleAvatarClick();
                            }
                        }}
                        role="button"
                        tabIndex={0}
                        aria-label="Ganti foto profil"
                    >
                        <UserAvatar useCurrentUser size="xl" showFallbackIcon />
                        <div className="absolute inset-0 bg-black/50 rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                            <Camera className="w-6 h-6 text-white" />
                        </div>
                        <input
                            type="file"
                            ref={avatarInputRef}
                            className="hidden"
                            accept="image/*"
                            onChange={handleAvatarChange}
                        />
                    </div>
                    <div>
                        <h2 className="text-xl font-bold text-slate-800 dark:text-white">{profile?.fullName}</h2>
                        <p className="text-slate-500">{profile?.email}</p>
                        {profile?.department && (
                            <p className="text-sm text-slate-400">{profile.department.name}</p>
                        )}
                        <button
                            type="button"
                            onClick={handleAvatarClick}
                            className="text-xs text-primary hover:text-primary/80 font-medium mt-1"
                        >
                            Ganti Foto
                        </button>
                    </div>
                </div>

                {/* Tabs */}
                <div className="flex gap-2 mb-6 flex-wrap">
                    <button
                        onClick={() => handleTabSelect('profile')}
                        className={`px-4 py-2 rounded-xl text-sm font-medium transition-colors duration-150 ${activeTab === 'profile'
                                ? 'bg-primary text-primary-foreground'
                                : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600'
                            }`}
                    >
                        <span className="flex items-center gap-2">
                            <User className="w-4 h-4" />
                            Profil
                        </span>
                    </button>
                    <button
                        onClick={() => handleTabSelect('notifications')}
                        className={`px-4 py-2 rounded-xl text-sm font-medium transition-colors duration-150 ${activeTab === 'notifications'
                                ? 'bg-primary text-primary-foreground'
                                : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600'
                            }`}
                    >
                        <span className="flex items-center gap-2">
                            <Bell className="w-4 h-4" />
                            Notifikasi
                        </span>
                    </button>
                    <button
                        onClick={() => handleTabSelect('password')}
                        className={`px-4 py-2 rounded-xl text-sm font-medium transition-colors duration-150 ${activeTab === 'password'
                                ? 'bg-primary text-primary-foreground'
                                : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600'
                            }`}
                    >
                        <span className="flex items-center gap-2">
                            <Lock className="w-4 h-4" />
                            Password
                        </span>
                    </button>
                    <button
                        onClick={() => handleTabSelect('appearance')}
                        className={`px-4 py-2 rounded-xl text-sm font-medium transition-colors duration-150 ${activeTab === 'appearance'
                                ? 'bg-primary text-primary-foreground'
                                : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600'
                            }`}
                    >
                        <span className="flex items-center gap-2">
                            <Palette className="w-4 h-4" />
                            Tampilan
                        </span>
                    </button>
                    <button
                        onClick={() => handleTabSelect('sounds')}
                        className={`px-4 py-2 rounded-xl text-sm font-medium transition-colors duration-150 ${activeTab === 'sounds'
                                ? 'bg-primary text-primary-foreground'
                                : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600'
                            }`}
                    >
                        <span className="flex items-center gap-2">
                            <Volume2 className="w-4 h-4" />
                            Suara Notifikasi
                        </span>
                    </button>
                    <button
                        onClick={() => handleTabSelect('signature')}
                        className={`px-4 py-2 rounded-xl text-sm font-medium transition-colors duration-150 ${activeTab === 'signature'
                                ? 'bg-primary text-primary-foreground'
                                : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600'
                            }`}
                    >
                        <span className="flex items-center gap-2">
                            <PenLine className="w-4 h-4" />
                            Tanda tangan saya
                        </span>
                    </button>
                </div>

                {/* Profile Form */}
                {activeTab === 'profile' && (
                    <form onSubmit={handleProfileSubmit} className="space-y-4">
                        <div>
                            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">
                                <span className="flex items-center gap-2">
                                    <User className="w-4 h-4" />
                                    Nama Lengkap
                                </span>
                            </label>
                            <input
                                type="text"
                                value={profileForm.fullName}
                                onChange={(e) => setProfileForm({ ...profileForm, fullName: e.target.value })}
                                readOnly={isHrisLinked}
                                aria-describedby={isHrisLinked ? 'client-hris-lock-hint' : undefined}
                                className={cn('w-full px-4 py-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-primary/50 outline-none text-slate-800 dark:text-white', isHrisLinked && lockedInputClass)}
                                required
                            />
                            {isHrisLinked && (
                                <p id="client-hris-lock-hint" className="text-xs text-slate-400 mt-1">
                                    Nama dan jabatan mengikuti data HRIS (NIK {profile?.employeeId}). Hubungi IT bila keliru.
                                </p>
                            )}
                        </div>

                        <div>
                            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">
                                <span className="flex items-center gap-2">
                                    <Mail className="w-4 h-4" />
                                    Email
                                </span>
                            </label>
                            <div className="flex items-center gap-2">
                                <div className="flex-1 min-w-0 px-4 py-3 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl">
                                    <span className="block truncate text-slate-700 dark:text-slate-200">
                                        {profile?.email || ''}
                                    </span>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setEmailDialogOpen(true)}
                                    className="shrink-0 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors duration-150"
                                >
                                    Ubah
                                </button>
                            </div>
                            <p className="text-xs text-slate-400 mt-1">
                                Perlu password Anda untuk mengubahnya.
                            </p>
                        </div>

                        <div>
                            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">
                                <span className="flex items-center gap-2">
                                    <Phone className="w-4 h-4" />
                                    Nomor Telepon
                                </span>
                            </label>
                            <input
                                type="tel"
                                value={profileForm.phoneNumber}
                                onChange={(e) => setProfileForm({ ...profileForm, phoneNumber: e.target.value })}
                                className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-primary/50 outline-none text-slate-800 dark:text-white"
                                placeholder="+62 xxx xxxx xxxx"
                            />
                        </div>

                        <div>
                            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">
                                <span className="flex items-center gap-2">
                                    <Building className="w-4 h-4" />
                                    Jabatan
                                </span>
                            </label>
                            <input
                                type="text"
                                value={profileForm.jobTitle}
                                onChange={(e) => setProfileForm({ ...profileForm, jobTitle: e.target.value })}
                                readOnly={isHrisLinked}
                                aria-describedby={isHrisLinked ? 'client-hris-lock-hint' : undefined}
                                className={cn('w-full px-4 py-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-primary/50 outline-none text-slate-800 dark:text-white', isHrisLinked && lockedInputClass)}
                                placeholder="mis. Staf Administrasi"
                            />
                        </div>

                        <button
                            type="submit"
                            disabled={updateProfileMutation.isPending}
                            className="w-full flex items-center justify-center gap-2 px-6 py-3 bg-primary text-primary-foreground font-bold rounded-xl hover:bg-primary/90 transition-colors disabled:opacity-50"
                        >
                            {updateProfileMutation.isPending ? (
                                <>
                                    <div className="w-4 h-4 border-2 border-slate-900/30 border-t-slate-900 rounded-full animate-spin"></div>
                                    Menyimpan...
                                </>
                            ) : (
                                <>
                                    <Save className="w-4 h-4" />
                                    Simpan Perubahan
                                </>
                            )}
                        </button>
                    </form>
                )}

                {/* Password Form */}
                {activeTab === 'password' && (
                    <form onSubmit={handlePasswordSubmit} className="space-y-4">
                        <div>
                            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">
                                Password Saat Ini
                            </label>
                            <input
                                type="password"
                                value={passwordForm.currentPassword}
                                onChange={(e) => setPasswordForm({ ...passwordForm, currentPassword: e.target.value })}
                                className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-primary/50 outline-none text-slate-800 dark:text-white"
                                required
                            />
                        </div>

                        <div>
                            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">
                                Password Baru
                            </label>
                            <input
                                type="password"
                                value={passwordForm.newPassword}
                                onChange={(e) => setPasswordForm({ ...passwordForm, newPassword: e.target.value })}
                                className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-primary/50 outline-none text-slate-800 dark:text-white"
                                required
                                minLength={PASSWORD_POLICY.minLength}
                            />
                            {passwordForm.newPassword.length > 0 && (
                                <ul className="mt-2 space-y-1">
                                    {getPasswordRequirements(passwordForm.newPassword).map((r) => (
                                        <li key={r.label} className={`text-xs flex items-center gap-1.5 ${r.met ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}`}>
                                            <span aria-hidden="true">{r.met ? '✓' : '○'}</span> {r.label}
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>

                        <div>
                            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">
                                Konfirmasi Password Baru
                            </label>
                            <input
                                type="password"
                                value={passwordForm.confirmPassword}
                                onChange={(e) => setPasswordForm({ ...passwordForm, confirmPassword: e.target.value })}
                                className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-primary/50 outline-none text-slate-800 dark:text-white"
                                required
                            />
                        </div>

                        <button
                            type="submit"
                            disabled={changePasswordMutation.isPending}
                            className="w-full flex items-center justify-center gap-2 px-6 py-3 bg-primary text-primary-foreground font-bold rounded-xl hover:bg-primary/90 transition-colors disabled:opacity-50"
                        >
                            {changePasswordMutation.isPending ? (
                                <>
                                    <div className="w-4 h-4 border-2 border-slate-900/30 border-t-slate-900 rounded-full animate-spin"></div>
                                    Mengubah...
                                </>
                            ) : (
                                <>
                                    <Lock className="w-4 h-4" />
                                    Ubah Password
                                </>
                            )}
                        </button>
                    </form>
                )}

                {/* Appearance Settings */}
                {activeTab === 'appearance' && (
                    <div className="space-y-4">
                        <p className="text-sm text-slate-500 dark:text-slate-400 mb-4">
                            Pilih tema tampilan aplikasi
                        </p>
                        <div className="grid grid-cols-2 gap-4">
                            <button
                                onClick={() => setTheme('dark')}
                                className={`p-5 rounded-2xl border-2 transition-colors duration-150 text-left space-y-3 group ${theme === 'dark'
                                        ? 'border-primary bg-primary/5'
                                        : 'border-slate-200 dark:border-slate-700 hover:border-primary/50 hover:bg-slate-50 dark:hover:bg-slate-700'
                                    }`}
                            >
                                <div className="w-10 h-10 bg-slate-900 rounded-xl flex items-center justify-center text-white group-hover:scale-110 transition-transform">
                                    <Moon className="w-5 h-5" />
                                </div>
                                <div>
                                    <p className="font-bold text-slate-800 dark:text-white">Mode Gelap</p>
                                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Tema kontras tinggi</p>
                                </div>
                            </button>
                            <button
                                onClick={() => setTheme('light')}
                                className={`p-5 rounded-2xl border-2 transition-colors duration-150 text-left space-y-3 group ${theme === 'light'
                                        ? 'border-primary bg-primary/5'
                                        : 'border-slate-200 dark:border-slate-700 hover:border-primary/50 hover:bg-slate-50 dark:hover:bg-slate-700'
                                    }`}
                            >
                                <div className="w-10 h-10 bg-white rounded-xl flex items-center justify-center text-yellow-500 shadow-sm border border-slate-200">
                                    <Sun className="w-5 h-5" />
                                </div>
                                <div>
                                    <p className="font-bold text-slate-800 dark:text-white">Mode Terang</p>
                                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Tampilan terang dan bersih</p>
                                </div>
                            </button>
                        </div>
                    </div>
                )}

                {/* Notification Settings */}
                {activeTab === 'notifications' && (
                    <div className="pt-2">
                        <NotificationSettings showAdminTools={false} />
                    </div>
                )}

                {/* Sound Settings */}
                {activeTab === 'sounds' && (
                    <div className="pt-2">
                        <SoundSettingsPage />
                    </div>
                )}

                {/* Saved Signature Settings */}
                {activeTab === 'signature' && (
                    <div className="pt-2">
                        <MySignatureSettings />
                    </div>
                )}
            </div>

            <ChangeEmailDialog
                open={emailDialogOpen}
                onOpenChange={setEmailDialogOpen}
                currentEmail={profile?.email || ''}
            />
        </div>
    );
};
