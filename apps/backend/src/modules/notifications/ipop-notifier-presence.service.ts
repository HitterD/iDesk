import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CacheService } from '../../shared/core/cache/cache.service';
import { signedIpopHeaders } from '../integrations/ipop/ipop-signature';
import { User } from '../users/entities/user.entity';

/** Contract with iPop (POST {"email"} -> {"online"}); this file is the only place that knows the path and shapes. */
export const NOTIFIER_PRESENCE_PATH = '/api/idesk/notifier-presence';
/** iPop must answer fast: a slow lookup would delay every push, so past this it counts as "not online". */
export const NOTIFIER_PRESENCE_TIMEOUT_MS = 1_500;
export const NOTIFIER_PRESENCE_CACHE_SECONDS = 30;
/** Ceiling for a whole `isOnline` call (waiting for a free slot + the request); past it the answer is "not online". */
export const NOTIFIER_PRESENCE_DEADLINE_MS = 2_000;
/** One event can hit many users; iPop rate-limits per IP (120/min), so only a few lookups run at once. */
export const NOTIFIER_PRESENCE_MAX_PARALLEL = 4;

/**
 * Whether the iPop Notifier (desktop app) of a user is online. iPop's Notifier already shows iDesk ticket events
 * (via the iPop webhook), so while it is online iDesk skips its own Web Push to avoid a double toast.
 *
 * Fail-open: iPop unreachable, slow, answering with an error or with something unexpected all mean `false`,
 * so the push goes out as usual. The answer (errors included, so a down iPop is not hit on every push) is
 * cached per user for 30 seconds.
 */
@Injectable()
export class IpopNotifierPresenceService {
    private readonly logger = new Logger(IpopNotifierPresenceService.name);
    private readonly inFlight = new Map<string, Promise<boolean>>();
    private active = 0;
    private readonly waiting: Array<() => void> = [];

    constructor(
        private readonly config: ConfigService,
        @InjectRepository(User) private readonly users: Repository<User>,
        @Optional() private readonly cache?: CacheService,
    ) {}

    /** On when IPOP_BASE_URL and the integration credentials are set, unless IPOP_NOTIFIER_PRESENCE_ENABLED=false. */
    isEnabled(): boolean {
        const flag = this.config.get<string>('IPOP_NOTIFIER_PRESENCE_ENABLED')?.trim().toLowerCase();
        return flag !== 'false' && Boolean(this.baseUrl() && this.credentials().clientId && this.credentials().secret);
    }

    async isOnline(userId: string): Promise<boolean> {
        if (!this.isEnabled()) return false;
        const cacheKey = `ipop:notifier-presence:${userId}`;
        const cached = await this.cache?.getAsync<boolean>(cacheKey).catch(() => null);
        if (typeof cached === 'boolean') return cached;

        return this.withDeadline(this.lookupOnce(userId, cacheKey));
    }

    /** The answer, or `false` once the deadline passes; the lookup itself carries on and still fills the cache. */
    private withDeadline(lookup: Promise<boolean>): Promise<boolean> {
        let timer: NodeJS.Timeout | undefined;
        const expired = new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), NOTIFIER_PRESENCE_DEADLINE_MS); });
        return Promise.race([lookup, expired]).finally(() => clearTimeout(timer));
    }

    /** Concurrent callers for the same user share one lookup. */
    private lookupOnce(userId: string, cacheKey: string): Promise<boolean> {
        let pending = this.inFlight.get(userId);
        if (!pending) {
            pending = this.withSlot(() => this.lookup(userId))
                .then(async (online) => {
                    await this.cache?.setAsync(cacheKey, online, NOTIFIER_PRESENCE_CACHE_SECONDS).catch(() => undefined);
                    return online;
                })
                .finally(() => this.inFlight.delete(userId));
            this.inFlight.set(userId, pending);
        }
        return pending;
    }

    /** Runs at most NOTIFIER_PRESENCE_MAX_PARALLEL lookups at a time; the rest wait their turn. */
    private async withSlot<T>(run: () => Promise<T>): Promise<T> {
        if (this.active >= NOTIFIER_PRESENCE_MAX_PARALLEL) {
            await new Promise<void>((resolve) => this.waiting.push(resolve)); // the slot is handed over, not re-counted
        } else {
            this.active++;
        }
        try {
            return await run();
        } finally {
            const next = this.waiting.shift();
            if (next) next();
            else this.active--;
        }
    }

    private async lookup(userId: string): Promise<boolean> {
        try {
            const user = await this.users.findOne({ where: { id: userId }, select: ['id', 'email'] });
            const email = user?.email?.trim();
            if (!email) return false;
            return await this.askIpop(email);
        } catch (error) {
            this.logger.debug(`iPop Notifier presence unavailable for ${userId}: ${(error as Error).message}`);
            return false;
        }
    }

    private async askIpop(email: string): Promise<boolean> {
        const { clientId, secret } = this.credentials();
        const body = JSON.stringify({ email });
        const res = await fetch(`${this.baseUrl()}${NOTIFIER_PRESENCE_PATH}`, {
            method: 'POST',
            headers: signedIpopHeaders(clientId, secret, body), // same HMAC as the iDesk -> iPop webhook
            body,
            signal: AbortSignal.timeout(NOTIFIER_PRESENCE_TIMEOUT_MS),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const answer = (await res.json()) as { online?: unknown } | null;
        return answer?.online === true;
    }

    private baseUrl(): string {
        return (this.config.get<string>('IPOP_BASE_URL') ?? '').trim().replace(/\/+$/, '');
    }

    private credentials(): { clientId: string; secret: string } {
        return {
            clientId: this.config.get<string>('IPOP_CLIENT_ID')?.trim() || '',
            secret: this.config.get<string>('IPOP_CLIENT_SECRET')?.trim() || '',
        };
    }
}
