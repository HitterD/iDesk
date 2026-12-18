import { ValidatedUser } from './auth-user.types';

export interface LoginValidationResult {
    success: boolean;
    user?: ValidatedUser;
    errorCode?: 'USER_NOT_FOUND' | 'WRONG_PASSWORD' | 'ACCOUNT_DISABLED' | 'IPOP_LOCKED';
}

export const IPOP_LOCKED_MESSAGE = 'Terlalu banyak percobaan password iPop dari iDesk. Tunggu 15 menit atau hubungi ICT.';
