import { Strategy } from 'passport-jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Injectable, Logger, UnauthorizedException, Inject, Optional } from '@nestjs/common';
import { CacheService } from '../../../../shared/core/cache/cache.service';
import { accessRevokedKey } from '../../application/access-revocation';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { AuthenticatedClaims, AuthenticatedUser } from '../../application/auth-user.types';
import { toAuthenticatedUser } from '../../application/auth-user.mapper';

/**
 * Custom JWT extractor that checks cookie first, then Authorization header
 * This supports both cookie-based auth (browser) and header-based auth (API clients)
 */
const cookieOrHeaderExtractor = (req: Request): string | null => {
    let token: string | null = null;

    // First, try to extract from HttpOnly cookie
    if (req && req.cookies) {
        token = req.cookies['access_token'];
    }

    // Fallback to Authorization header for API clients
    if (!token && req.headers.authorization) {
        const [type, headerToken] = req.headers.authorization.split(' ');
        if (type === 'Bearer' && headerToken) {
            token = headerToken;
        }
    }

    return token;
};

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
    private readonly logger = new Logger(JwtStrategy.name);

    constructor(@Inject(ConfigService) config: ConfigService, @Optional() private readonly cache?: CacheService) {
        const jwtSecret = config.getOrThrow<string>('JWT_SECRET');

        super({
            jwtFromRequest: cookieOrHeaderExtractor,
            ignoreExpiration: false,
            secretOrKey: jwtSecret,
        });
    }

    async validate(payload: AuthenticatedClaims & { iat?: number }): Promise<AuthenticatedUser> {
        if (!payload?.sub || !payload.username || !payload.role || !payload.fullName || payload.type !== 'access') {
            throw new UnauthorizedException('Invalid token payload');
        }

        // Tokens issued before a password reset, deactivation or role change are refused.
        if (this.cache && typeof payload.iat === 'number') {
            const revokedAt = await this.cache.getAsync<number>(accessRevokedKey(payload.sub));
            if (typeof revokedAt === 'number' && payload.iat < revokedAt) {
                throw new UnauthorizedException('Session revoked');
            }
        }

        // Only log user ID in development, never log full payload
        if (process.env.NODE_ENV !== 'production') {
            this.logger.debug(`Validating user: ${payload.sub}`);
        }

        return toAuthenticatedUser({
            id: payload.sub,
            email: payload.username,
            role: payload.role,
            fullName: payload.fullName,
            siteId: payload.siteId ?? null,
            employeeId: payload.employeeId ?? null,
        });
    }
}
