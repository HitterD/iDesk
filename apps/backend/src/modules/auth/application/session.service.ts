import { Injectable, Logger, Optional, UnauthorizedException } from '@nestjs/common';
import { CacheService } from '../../../shared/core/cache/cache.service';
import { ACCESS_REVOCATION_TTL_SECONDS, accessRevokedKey } from './access-revocation';
import { OnEvent } from '@nestjs/event-emitter';
import { UsersService } from '../../users/users.service';
import { RefreshSessionStore } from '../infrastructure/refresh-session.store';
import { RefreshConsumeResult } from './refresh-session.types';
import { ValidatedUser } from './auth-user.types';
import { User } from '../../users/entities/user.entity';
import { IssuedTokens } from './token.service';
import { resolveRefreshSessionMode } from '../../../shared/core/config/security.config';

const REFRESH_SESSION_MODE = resolveRefreshSessionMode();

/**
 * Why a refresh was refused, sent as `errorCode` so the login page can tell the user why they were
 * signed out instead of just showing the form again.
 */
export const SESSION_END_REASON = {
    ACCOUNT_DISABLED: 'ACCOUNT_DISABLED',
    /** Legacy mode keeps one session per user: a sign-in elsewhere replaced this one. */
    SESSION_REPLACED: 'SESSION_REPLACED',
    /** The session was ended on purpose: reuse of an old token, logout, password reset. */
    SESSION_REVOKED: 'SESSION_REVOKED',
    SESSION_EXPIRED: 'SESSION_EXPIRED',
} as const;
export type SessionEndReason = (typeof SESSION_END_REASON)[keyof typeof SESSION_END_REASON];

export class SessionEndedException extends UnauthorizedException {
    constructor(readonly reason: SessionEndReason, message: string) {
        super({ statusCode: 401, message, errorCode: reason });
    }
}

export class RefreshTokenReuseException extends SessionEndedException {
    constructor() {
        super(SESSION_END_REASON.SESSION_REVOKED, 'Refresh token reuse detected');
    }
}

@Injectable()
export class SessionService {
    private readonly logger = new Logger(SessionService.name);

    constructor(
        private readonly usersService: UsersService,
        private readonly refreshSessionStore: RefreshSessionStore,
        @Optional() private readonly cache?: CacheService,
    ) {}

    async persist(user: ValidatedUser, tokens: IssuedTokens): Promise<void> {
        if (REFRESH_SESSION_MODE === 'redis' || REFRESH_SESSION_MODE === 'dual') {
            await this.refreshSessionStore.create({
                token: tokens.refresh_token,
                tokenId: tokens.tokenId,
                familyId: tokens.familyId,
                parentId: tokens.parentId,
                userId: user.id,
                expiresAt: tokens.refreshExpiresAt,
            });
        }
        if (REFRESH_SESSION_MODE !== 'redis') {
            await this.usersService.setCurrentRefreshToken(tokens.refresh_token, user.id);
        }
    }

    async rotate(token: string, claims: { sub: string; tokenId?: string; familyId?: string; rememberMe?: boolean }): Promise<User> {
        const isRotationToken = Boolean(claims.tokenId && claims.familyId);
        if (REFRESH_SESSION_MODE === 'redis' && !isRotationToken) {
            throw new SessionEndedException(SESSION_END_REASON.SESSION_EXPIRED, 'Invalid token type');
        }

        let user: User | null = null;
        let checkLegacy = REFRESH_SESSION_MODE === 'legacy' || !isRotationToken;
        if (!checkLegacy) {
            const consumed: RefreshConsumeResult = await this.refreshSessionStore.consume(claims.familyId!, claims.tokenId!);
            if (consumed.status === 'reused') {
                await this.refreshSessionStore.invalidateFamily(claims.familyId!);
                // In dual mode the legacy hash would otherwise let a stolen family back in through the fallback below.
                if (REFRESH_SESSION_MODE === 'dual') await this.usersService.removeRefreshToken(claims.sub);
                throw new RefreshTokenReuseException();
            }
            if (consumed.status === 'valid' && consumed.session.userId === claims.sub) {
                user = (await this.usersService.findById(claims.sub)) ?? null;
            } else if (consumed.status === 'missing' && REFRESH_SESSION_MODE === 'dual') {
                // Sessions started while the server ran in legacy mode are not in Redis yet. Accept them
                // once through the legacy hash, so switching to dual does not sign everyone out.
                checkLegacy = true;
            } else {
                throw new SessionEndedException(SESSION_END_REASON.SESSION_EXPIRED, 'Invalid refresh token');
            }
        }
        if (checkLegacy) {
            user = await this.usersService.getUserIfRefreshTokenMatches(token, claims.sub);
            if (!user) throw await this.legacyRefusal(claims.sub);
        }
        if (!user) throw new SessionEndedException(SESSION_END_REASON.SESSION_EXPIRED, 'Invalid refresh token');
        // A deactivated account must not keep minting tokens with an old refresh token.
        if (user.isActive === false) {
            await this.invalidateUser(user.id);
            throw new SessionEndedException(SESSION_END_REASON.ACCOUNT_DISABLED, 'Account is disabled');
        }
        return user;
    }

    /**
     * The legacy store keeps one refresh hash per user. A different hash means a sign-in elsewhere
     * replaced this session; no hash means it was ended (logout, reset, deactivation).
     */
    private async legacyRefusal(userId: string): Promise<SessionEndedException> {
        const owner = await this.usersService.findById(userId).catch(() => null);
        if (owner?.isActive === false) {
            return new SessionEndedException(SESSION_END_REASON.ACCOUNT_DISABLED, 'Account is disabled');
        }
        return owner?.hashedRefreshToken
            ? new SessionEndedException(SESSION_END_REASON.SESSION_REPLACED, 'Signed in on another device')
            : new SessionEndedException(SESSION_END_REASON.SESSION_REVOKED, 'Invalid refresh token');
    }

    /** Users module asks for this on deactivation and role change. */
    @OnEvent('user.sessions.revoke', { async: true })
    async handleRevokeEvent(payload: { userId?: string }): Promise<void> {
        if (!payload?.userId) return;
        try {
            await this.invalidateUser(payload.userId);
            await this.revokeAccessTokens(payload.userId);
        } catch (err) {
            this.logger.error(`Failed to revoke sessions for ${payload.userId}: ${(err as Error).message}`);
        }
    }

    /** Refuse access tokens issued before now; see access-revocation.ts. */
    async revokeAccessTokens(userId: string): Promise<void> {
        await this.cache?.setAsync(accessRevokedKey(userId), Math.floor(Date.now() / 1000), ACCESS_REVOCATION_TTL_SECONDS);
    }

    async invalidateUser(userId: string): Promise<void> {
        if (REFRESH_SESSION_MODE === 'redis' || REFRESH_SESSION_MODE === 'dual') {
            await this.refreshSessionStore.invalidateUserSessions(userId);
        }
        if (REFRESH_SESSION_MODE !== 'redis') {
            await this.usersService.removeRefreshToken(userId);
        }
    }
}
