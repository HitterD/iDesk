import { Strategy } from 'passport-local';
import { PassportStrategy } from '@nestjs/passport';
import { Injectable, UnauthorizedException, HttpException, HttpStatus, Optional } from '@nestjs/common';
import { CacheService } from '../../../../shared/core/cache/cache.service';
import { AuthService } from '../../application/auth.service';
import { ValidatedUser } from '../../application/auth-user.types';
import { Request } from 'express';
import { IPOP_LOCKED_MESSAGE } from '../../application/auth-validation.types';

// Custom exception with error code for frontend
class LoginException extends HttpException {
    constructor(message: string, errorCode: string) {
        super(
            {
                statusCode: HttpStatus.UNAUTHORIZED,
                message,
                errorCode,
            },
            HttpStatus.UNAUTHORIZED,
        );
    }
}

/** Failed sign-ins allowed per account before it is locked for LOCKOUT_WINDOW_SECONDS. */
export const MAX_FAILED_LOGINS = 10;
export const LOCKOUT_WINDOW_SECONDS = 15 * 60;
const GENERIC_LOGIN_MESSAGE = 'Email/NIK atau password salah';

class AccountLockedException extends HttpException {
    constructor() {
        super(
            {
                statusCode: HttpStatus.TOO_MANY_REQUESTS,
                message: 'Terlalu banyak percobaan login gagal. Coba lagi dalam 15 menit.',
                errorCode: 'ACCOUNT_LOCKED',
            },
            HttpStatus.TOO_MANY_REQUESTS,
        );
    }
}

@Injectable()
export class LocalStrategy extends PassportStrategy(Strategy) {
    constructor(private authService: AuthService, @Optional() private readonly cache?: CacheService) {
        super({
            usernameField: 'email', // We use email as username
            passReqToCallback: true,
        });
    }

    private failureKey(identifier: string): string {
        return `auth:login-fail:${(identifier || '').trim().toLowerCase()}`;
    }

    async validate(request: Request, email: string, pass: string): Promise<ValidatedUser> {
        // Per-account lockout: per-IP throttling alone does not stop a spread-out
        // password-guessing attack against one account.
        const key = this.failureKey(email);
        const failures = (await this.cache?.getAsync<number>(key)) ?? 0;
        if (failures >= MAX_FAILED_LOGINS) {
            throw new AccountLockedException();
        }

        const result = await this.authService.validateUserWithDetails(email, pass, request);

        if (!result.success) {
            if (result.errorCode === 'USER_NOT_FOUND' || result.errorCode === 'WRONG_PASSWORD' || result.errorCode === 'IPOP_LOCKED') {
                await this.cache?.setAsync(key, failures + 1, LOCKOUT_WINDOW_SECONDS);
            }
            switch (result.errorCode) {
                // Same answer for an unknown account and a wrong password, so the
                // login form cannot be used to find out which emails/NIKs exist.
                case 'USER_NOT_FOUND':
                case 'WRONG_PASSWORD':
                    throw new LoginException(GENERIC_LOGIN_MESSAGE, 'WRONG_PASSWORD');
                case 'IPOP_LOCKED':
                    throw new LoginException(IPOP_LOCKED_MESSAGE, 'IPOP_LOCKED');
                case 'ACCOUNT_DISABLED':
                    throw new LoginException(
                        'Your account has been disabled. Contact administrator',
                        'ACCOUNT_DISABLED'
                    );
                default:
                    throw new UnauthorizedException('Login failed');
            }
        }

        if (!result.user) {
            throw new UnauthorizedException('Login failed');
        }

        if (failures > 0) await this.cache?.delAsync(key);
        return result.user;
    }
}

