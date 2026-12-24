import type { DocumentCopy } from './document-copy';

export const PASSWORD_KEPT_TEXT = 'Password lama tetap berlaku';
export const PASSWORD_MASK = '•••••••• (disamarkan)';

/** The access data as ICT gives it. `passwordKept` alone decides the wording: a stored old password may still exist. */
export interface FinalAccess { server: string; username: string; password: string; passwordKept: boolean }

/** What is printed in the password cell of one copy. */
export function passwordText(access: FinalAccess, copy: DocumentCopy): string {
    if (access.passwordKept) return PASSWORD_KEPT_TEXT;
    return copy === 'FULL' ? access.password : PASSWORD_MASK;
}

/** Only a document that prints a real password needs a separate, encrypted copy. */
export const hasSecret = (access: FinalAccess | null): boolean => Boolean(access && !access.passwordKept && access.password);
