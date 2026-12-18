import axios from 'axios';

type LoginErrorBody = { message?: string | string[]; errorCode?: string };

const asLoginErrorBody = (value: unknown): LoginErrorBody => {
  if (typeof value === 'object' && value !== null) {
    return value as LoginErrorBody;
  }
  return {};
};

export interface LoginError {
  type: 'error' | 'warning' | 'info';
  message: string;
  details?: string;
  errorCode?: string;
}

export const MAX_LOGIN_ATTEMPTS = 5;
export const RATE_LIMIT_WINDOW_SECONDS = 60;

export const getErrorFromResponse = (err: unknown, currentAttempts: number): LoginError => {
  if (axios.isAxiosError(err)) {
    const status = err.response?.status;
    const data = asLoginErrorBody(err.response?.data);
    const message = data.message;
    const errorCode = data.errorCode;

    if (!err.response) {
      return {
        type: 'error',
        message: 'Tidak dapat terhubung ke server',
        details: 'Periksa koneksi jaringan Anda, lalu coba beberapa saat lagi.',
      };
    }

    if (errorCode) {
      switch (errorCode) {
        // The server answers the same for an unknown account and a wrong password.
        case 'USER_NOT_FOUND':
        case 'WRONG_PASSWORD':
          return {
            type: 'error',
            message: 'Email/NIK atau password salah',
            details: 'Periksa kembali data login Anda. Akun dikunci sementara setelah 10 kali gagal.',
            errorCode,
          };
        case 'ACCOUNT_LOCKED':
          return { type: 'warning', message: 'Akun dikunci sementara', details: 'Terlalu banyak percobaan gagal. Coba lagi dalam 15 menit.', errorCode };
        case 'IPOP_LOCKED':
          return { type: 'warning', message: 'Percobaan masuk iPop dibatasi', details: 'Terlalu banyak percobaan password iPop dari iDesk. Tunggu 15 menit atau hubungi ICT.', errorCode };
        case 'ACCOUNT_DISABLED':
          return { type: 'error', message: 'Akun dinonaktifkan', details: 'Silakan hubungi administrator sistem.', errorCode };
      }
    }

    switch (status) {
      case 400:
        return { type: 'error', message: 'Permintaan tidak valid', details: Array.isArray(message) ? message.join(', ') : message };
      case 401: {
        const remainingAttempts = Math.max(0, MAX_LOGIN_ATTEMPTS - currentAttempts - 1);
        return {
          type: 'error',
          message: (message as string) || 'Email/NIK atau password salah',
          details: remainingAttempts > 0
            ? `Sisa ${remainingAttempts} percobaan.`
            : 'Ini percobaan terakhir Anda.',
        };
      }
      case 403:
        return { type: 'error', message: 'Akses ditolak', details: 'Anda tidak memiliki izin.' };
      case 423:
        return { type: 'warning', message: 'Akun dikunci sementara', details: 'Terlalu banyak percobaan. Tunggu 15 menit.' };
      case 429:
        return { type: 'warning', message: 'Terlalu banyak percobaan', details: `Tunggu ${RATE_LIMIT_WINDOW_SECONDS} detik.` };
      case 500: case 502: case 503:
        return { type: 'error', message: 'Server tidak tersedia', details: 'Sistem sedang tidak dapat diakses. Coba lagi nanti.' };
      default:
        return { type: 'error', message: (message as string) || 'Login gagal', details: 'Terjadi kesalahan yang tidak terduga.' };
    }
  }
  return { type: 'error', message: 'Login gagal', details: 'Terjadi kesalahan sistem. Silakan coba lagi.' };
};
