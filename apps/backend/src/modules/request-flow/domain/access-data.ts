import { EFormType } from '../../eform-request/entities/eform-request.entity';
import type { FulfillDto } from '../dto/fulfill.dto';
import { PERIOD_ERROR } from './eform-period';

export const ACCESS_DATA_ERROR = {
    vpnNeedsCredentials: 'Akses VPN wajib dicatat dengan IP Server, Username dan Password',
    serverRequired: 'IP Server wajib diisi',
    keptOnlyVpn: '"Password lama tetap berlaku" hanya untuk akses VPN dan Email',
    emailNeedsCredentials: 'Username dan Password awal email wajib diisi',
    keptWithPassword: 'Kosongkan password bila password lama tetap berlaku',
} as const;

/** Access with a password iDesk hands over: a VPN prints it on the document, an e-mail account only shows it in "Lihat kredensial" (Q22). */
const HOLDS_PASSWORD: readonly EFormType[] = [EFormType.VPN, EFormType.EMAIL];

type AccessData = Pick<FulfillDto, 'mode' | 'server' | 'password' | 'passwordKept' | 'accessExpiresAt'>;

/** Why this access data is not enough for the form type, or null. `requestedEnd` is the end date asked for in the form. */
export function accessDataError(formType: EFormType, dto: AccessData, requestedEnd: unknown): string | null {
    if (dto.passwordKept && !HOLDS_PASSWORD.includes(formType)) return ACCESS_DATA_ERROR.keptOnlyVpn;
    if (dto.passwordKept && dto.password) return ACCESS_DATA_ERROR.keptWithPassword;
    if (formType !== EFormType.VPN) return null;
    if (dto.mode !== 'CREDENTIALS') return ACCESS_DATA_ERROR.vpnNeedsCredentials;
    if (!dto.server?.trim()) return ACCESS_DATA_ERROR.serverRequired;
    // Left out keeps the date asked for; `null` would clear it, which leaves the access permanent.
    const end = dto.accessExpiresAt === undefined ? requestedEnd : dto.accessExpiresAt;
    if (!end) return PERIOD_ERROR.endRequired;
    return null;
}
