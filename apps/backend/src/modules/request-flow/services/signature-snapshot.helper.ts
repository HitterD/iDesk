import { BadRequestException, Logger } from '@nestjs/common';
import type { Request } from 'express';
import type { SignatureSource, UserSignatureService } from '../../users/user-signature.service';

export interface PreparedSigningSnapshot {
    signatureData: string;
    source: SignatureSource;
    shouldSaveForNext: boolean;
}

const logger = new Logger('SignatureSnapshot');

/** Prepares a signature PNG snapshot before a flow transaction (using `UserSignatureService` when injected). */
export async function prepareSigningSnapshot(
    userSignatures: UserSignatureService | undefined,
    params: {
        userId: string;
        signatureData?: string;
        useSavedSignature?: boolean;
        signatureSource?: SignatureSource;
        saveForNext?: boolean;
    },
): Promise<PreparedSigningSnapshot> {
    if (userSignatures) {
        return userSignatures.prepareSigningSnapshot(params);
    }
    if (params.useSavedSignature || !params.signatureData) {
        throw new BadRequestException('Tanda tangan wajib diisi');
    }
    return {
        signatureData: params.signatureData,
        source: params.signatureSource === 'upload' ? 'upload' : 'draw',
        shouldSaveForNext: false,
    };
}

/** Saves the submitted signature as the user's reusable profile signature AFTER the main transaction commits. */
export async function persistSavedSignatureAfterCommit(
    userSignatures: UserSignatureService | undefined,
    params: { userId: string; signatureData: string; shouldSaveForNext: boolean; request?: Request },
): Promise<boolean> {
    if (!userSignatures || !params.shouldSaveForNext) return false;
    try {
        return await userSignatures.commitSavedSignatureIfRequested(params);
    } catch (err) {
        logger.warn(`Failed persisting saved signature for user ${params.userId}: ${(err as Error).message}`);
        return false;
    }
}
