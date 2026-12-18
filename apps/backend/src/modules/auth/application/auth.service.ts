import { Injectable, UnauthorizedException, BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { RegisterDto } from '../presentation/dto/register.dto';
import { ChangePasswordDto } from '../presentation/dto/change-password.dto';
import { UsersService } from '../../users/users.service';
import { UserRole } from '../../users/enums/user-role.enum';
import { AuditService } from '../../audit/audit.service';
import { AuditAction } from '../../audit/entities/audit-log.entity';
import * as bcrypt from 'bcrypt';
import { Request } from 'express';
import { BCRYPT_ROUNDS } from '../../../shared/core/config/security.config';
import { TokenService } from './token.service';
import { SessionService, RefreshTokenReuseException, SessionEndedException, SESSION_END_REASON } from './session.service';
import { ValidatedUser } from './auth-user.types';
import { toValidatedUser } from './auth-user.mapper';
import { validatePasswordPolicy } from './password-policy';
import { CredentialValidatorService } from './credential-validator.service';
import { AuthEventPublisher, AUTH_EVENT } from './auth-events';
import { LoginValidationResult } from './auth-validation.types';
import { RefreshTokenClaims } from './refresh-session.types';

export type { LoginValidationResult } from './auth-validation.types';

/** Site assumed when an account's site cannot be determined (main server location). */
const DEFAULT_SITE_CODE = 'SPJ';
/** Site codes recognised in an email address when the account has no site, checked in this order. */
const EMAIL_SITE_HINTS = ['KRW', 'JTB', 'SMG', 'SKD'] as const;


@Injectable()
export class AuthService {
    constructor(
        private usersService: UsersService,
        private auditService: AuditService,
        private readonly tokenService: TokenService,
        private readonly sessionService: SessionService,
        private readonly credentialValidator: CredentialValidatorService,
        private readonly authEvents: AuthEventPublisher,
    ) { }

    async changePassword(userId: string, dto: ChangePasswordDto, request?: Request) {
        const user = await this.usersService.findById(userId);
        if (!user) {
            throw new UnauthorizedException('User not found');
        }

        const isMatch = await bcrypt.compare(dto.currentPassword, user.password || '');
        if (!isMatch) {
            throw new BadRequestException('Current password is incorrect');
        }
        const passwordPolicy = validatePasswordPolicy(dto.newPassword, {
            email: user.email,
            fullName: user.fullName,
            nik: user.employeeId,
        });
        if (!passwordPolicy.valid) {
            throw new BadRequestException(passwordPolicy.message || `Password policy violation: ${passwordPolicy.reason}`);
        }

        const newPasswordHash = await bcrypt.hash(dto.newPassword, BCRYPT_ROUNDS);
        await this.usersService.updatePassword(userId, newPasswordHash);
        await this.usersService.update(userId, { mustChangePassword: false });

        // A changed password must not leave old refresh families usable. Synchronous:
        // if the store is unavailable the change fails rather than leaving live sessions.
        await this.sessionService.invalidateUser(userId);

        // Security audit must finish before confirming password change.
        await this.auditService.log({
            userId,
            action: AuditAction.PASSWORD_CHANGE,
            entityType: 'user',
            entityId: userId,
            description: `User ${user.fullName} changed their password`,
            request,
        });
        this.authEvents.emit(AUTH_EVENT.PASSWORD_CHANGED, { userId, outcome: 'success' });

        return { message: 'Password updated successfully' };
    }

    /** Validate credentials with one typed boundary for email and NIK identities. */
    async validateUserWithDetails(identifier: string, pass: string, request?: Request): Promise<LoginValidationResult> {
        return this.credentialValidator.validate(identifier, pass, request);
    }

    /** Compatibility surface for callers that only need a boolean credential check. */
    async validateUser(email: string, pass: string): Promise<ValidatedUser | null> {
        const user = await this.usersService.findByEmail(email);
        if (user && await bcrypt.compare(pass, user.password || '')) return toValidatedUser(user);
        return null;
    }

    async login(user: ValidatedUser, request?: Request, rememberMe = false, familyId?: string, parentId?: string) {
        await this.usersService.update(user.id, { lastActiveAt: new Date() });
        const tokens = this.tokenService.issueRefreshToken(user, familyId, parentId, rememberMe);
        await this.sessionService.persist(user, tokens);
        this.authEvents.emit(AUTH_EVENT.LOGIN_SUCCEEDED, {
            userId: user.id,
            role: user.role,
            method: user.email.includes('@') ? 'email' : 'nik',
            outcome: 'success',
        });

        await this.auditService.log({
            userId: user.id,
            action: AuditAction.USER_LOGIN,
            entityType: 'auth',
            entityId: user.id,
            description: `User ${user.fullName} logged in`,
            newValue: { email: user.email, role: user.role },
            request,
        });

        return {
            access_token: tokens.access_token,
            refresh_token: tokens.refresh_token,
            user,
            expiresIn: tokens.expiresIn,
            refreshExpiresIn: tokens.refreshExpiresIn,
        };
    }

    async refreshToken(token: string, request?: Request) {
        let decoded: RefreshTokenClaims | undefined;
        try {
            decoded = this.tokenService.verifyRefreshToken(token);
            const user = await this.sessionService.rotate(token, decoded);
            return this.login(
                toValidatedUser(user),
                request,
                decoded.rememberMe === true,
                decoded.familyId,
                decoded.tokenId,
            );
        } catch (error) {
            if (error instanceof RefreshTokenReuseException) {
                this.authEvents.emit(AUTH_EVENT.REFRESH_REUSED, { userId: decoded?.sub, outcome: 'reused' });
            }
            if (error instanceof UnauthorizedException) throw error;
            if (error instanceof ServiceUnavailableException) throw error;
            throw new SessionEndedException(SESSION_END_REASON.SESSION_EXPIRED, 'Refresh token is invalid or expired');
        }
    }

    /** Owner of a still-valid refresh cookie, or null. Lets logout revoke a session whose access token already expired. */
    userIdFromRefreshToken(token: unknown): string | null {
        if (typeof token !== 'string' || !token) return null;
        try {
            return this.tokenService.verifyRefreshToken(token).sub;
        } catch {
            return null;
        }
    }

    async logout(user: { userId: string } | null | undefined, request?: Request) {
        if (user?.userId) {
            await this.sessionService.invalidateUser(user.userId);
            await this.auditService.log({
                userId: user.userId,
                action: AuditAction.USER_LOGOUT,
                entityType: 'auth',
                entityId: user.userId,
                description: `User logged out`,
                request,
            });
            this.authEvents.emit(AUTH_EVENT.LOGOUT, { userId: user.userId, outcome: 'success' });
        }
    }

    /**
     * Public self-registration. The role is pinned to USER here rather than taken
     * from the payload: this endpoint is unauthenticated, so honouring a
     * caller-supplied role would be a privilege-escalation path to ADMIN.
     * Promotion is admin-only (POST /users, PATCH /users/:id/role).
     */
    async register(registerDto: RegisterDto) {
        return this.usersService.createUser({
            ...registerDto,
            role: UserRole.USER,
        });
    }

    async issueSsoTicket(identifier: string): Promise<string | null> {
        let user: any = null;
        if (identifier.includes('@')) {
            user = await this.usersService.findByEmail(identifier.toLowerCase());
        } else {
            user = await this.usersService.findByEmployeeId(identifier);
            if (!user) {
                user = await this.usersService.findById(identifier);
            }
        }
        if (!user || user.isActive === false) return null;
        return this.tokenService.generateOneTimeTicket(user.id);
    }

    async consumeSsoTicket(ticket: string, request?: Request) {
        const userId = this.tokenService.consumeOneTimeTicket(ticket);
        if (!userId) return null;
        const user = await this.usersService.findById(userId);
        if (!user || user.isActive === false) return null;
        return this.login(toValidatedUser(user), request, true);
    }

    /**
     * Site code for S2S callers: the account's site from the sites table (so new sites such as SKD need no code change);
     * an unknown site id falls back to SPJ, an account without site is guessed from its email (legacy behaviour).
     */
    async siteCodeOf(user: { siteId?: string | null; email?: string | null }): Promise<string> {
        if (user.siteId) return (await this.usersService.findSiteCode(user.siteId)) ?? DEFAULT_SITE_CODE;
        const email = user.email?.toLowerCase() ?? '';
        return EMAIL_SITE_HINTS.find((code) => email.includes(code.toLowerCase())) ?? DEFAULT_SITE_CODE;
    }

    async resolveNik(nik: string): Promise<{
        userId: string;
        employeeId: string;
        fullName: string;
        role: UserRole;
        siteId: string | null;
        siteCode: string;
    } | null> {
        const trimmed = (nik || '').trim();
        if (!trimmed) return null;
        const user = await this.usersService.findByEmployeeId(trimmed);
        if (!user || user.isActive === false) return null;

        const siteCode = await this.siteCodeOf(user);

        return {
            userId: user.id,
            employeeId: user.employeeId || trimmed,
            fullName: user.fullName,
            role: user.role,
            siteId: user.siteId ?? null,
            siteCode,
        };
    }
}

