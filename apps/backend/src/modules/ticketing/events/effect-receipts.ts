import type { Logger } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

/**
 * Travels with an event whose effects have to be known to have happened (`NasSubmitJobService`). Nest swallows what a
 * listener throws, so a listener reports through this instead: each thing it does has a key, runs once over all
 * retries, and a failure keeps the job open.
 */
export interface EffectReceipts {
    /** Runs `work` unless `key` was done before. A failure is noted for the retry, not thrown; false then. */
    once(key: string, work: () => Promise<unknown>): Promise<boolean>;
    /** Like `once`, with the receipt in the transaction of `work`; `work` returns false when there was nothing to do. Throws. */
    commitOnce(key: string, work: (manager: EntityManager) => Promise<boolean>): Promise<boolean>;
    /** What follows `prefix` in a key that was done. */
    find(prefix: string): string | undefined;
}

/** For events nobody keeps receipts for: a failure is logged and the rest goes on. */
export const bestEffort = (logger: Pick<Logger, 'error'>): Pick<EffectReceipts, 'once'> => ({
    once: async (key, work) => {
        try {
            await work();
            return true;
        } catch (error) {
            logger.error(`${key} failed: ${(error as Error)?.message ?? error}`, (error as Error)?.stack);
            return false;
        }
    },
});

/** `MailDispatchService.send` reports a refused mail in its result; mail that is switched off is not a failure. */
export function assertMailAccepted(result: { success?: boolean; skipped?: boolean; error?: string } | null | undefined): void {
    if (result?.success === false && !result.skipped) throw new Error(result.error ?? 'Mail was not accepted');
}
