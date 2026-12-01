import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import { basename, join, resolve } from 'path';
import type { Request } from 'express';
import { Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/entities/audit-log.entity';
import { User } from './entities/user.entity';
import {
    detectImageKind,
    extractSignatureBuffer,
    processSignatureImage,
    SIGNATURE_MAX_INPUT_BYTES,
    type ProcessedSignature,
} from './signature-processor';

// eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-explicit-any
let sharp: any;
try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    sharp = require('sharp');
} catch {
    sharp = null;
}

export const USER_SIGNATURES_DIR = 'user-signatures';
export type SignatureSource = 'saved' | 'draw' | 'upload';

export interface SavedSignatureMetadata {
    hasSignature: boolean;
    updatedAt: string | null;
    sizeBytes: number | null;
    width: number | null;
    height: number | null;
}

export interface SaveSignatureResult extends SavedSignatureMetadata {
    originalSizeBytes: number;
    bgRemoved: boolean;
    cropped: boolean;
    resized: boolean;
}

export interface PreviewSignatureResult {
    originalDataUrl: string;
    cleanedDataUrl: string;
    originalSizeBytes: number;
    sizeBytes: number;
    width: number;
    height: number;
    bgRemoved: boolean;
    cropped: boolean;
    resized: boolean;
}

const PNG_DATA_URL_PREFIX = 'data:image/png;base64,';

/**
 * Private per-user saved signatures under `uploads/user-signatures`. Files are never exposed
 * through `/uploads` static URLs; owners read or manage them via `/users/me/signature`, and
 * approval/request services copy a static PNG snapshot at signing time.
 */
@Injectable()
export class UserSignatureService {
    private readonly logger = new Logger(UserSignatureService.name);

    constructor(
        @InjectRepository(User) private readonly userRepo: Repository<User>,
        @Optional() private readonly auditService?: AuditService,
    ) {}

    private dirPath(): string {
        const uploadRoot = process.env.UPLOAD_DIR || join(process.cwd(), 'uploads');
        return resolve(uploadRoot, USER_SIGNATURES_DIR);
    }

    private resolveSafeFile(storedPath: string | null | undefined): string | null {
        if (!storedPath) return null;
        const name = basename(storedPath);
        if (!name || name === '.' || name === '..') return null;
        const dir = this.dirPath();
        const candidate = resolve(dir, name);
        if (!candidate.startsWith(dir)) return null;
        return candidate;
    }

    async getMetadata(userId: string): Promise<SavedSignatureMetadata> {
        const user = await this.userRepo.findOne({ where: { id: userId } });
        if (!user || !user.signaturePath) {
            return { hasSignature: false, updatedAt: null, sizeBytes: null, width: null, height: null };
        }
        const filePath = this.resolveSafeFile(user.signaturePath);
        if (!filePath) {
            return { hasSignature: false, updatedAt: null, sizeBytes: null, width: null, height: null };
        }
        try {
            const stat = await fs.stat(filePath);
            let width: number | null = null;
            let height: number | null = null;
            if (sharp) {
                const meta = await sharp(filePath).metadata().catch(() => null);
                width = meta?.width ?? null;
                height = meta?.height ?? null;
            }
            return {
                hasSignature: true,
                updatedAt: user.signatureUpdatedAt ? new Date(user.signatureUpdatedAt).toISOString() : null,
                sizeBytes: stat.size,
                width,
                height,
            };
        } catch {
            return { hasSignature: false, updatedAt: null, sizeBytes: null, width: null, height: null };
        }
    }

    async getOwnerSignatureFile(userId: string): Promise<{ buffer: Buffer; updatedAt: Date | null }> {
        const user = await this.userRepo.findOne({ where: { id: userId } });
        const filePath = this.resolveSafeFile(user?.signaturePath);
        if (!user || !filePath) {
            throw new NotFoundException('Anda belum memiliki tanda tangan tersimpan');
        }
        try {
            const buffer = await fs.readFile(filePath);
            return { buffer, updatedAt: user.signatureUpdatedAt ?? null };
        } catch {
            throw new NotFoundException('Berkas tanda tangan tersimpan tidak ditemukan');
        }
    }

    async getAsDataUrl(userId: string): Promise<string | null> {
        const user = await this.userRepo.findOne({ where: { id: userId } });
        const filePath = this.resolveSafeFile(user?.signaturePath);
        if (!user || !filePath) return null;
        try {
            const buffer = await fs.readFile(filePath);
            return `${PNG_DATA_URL_PREFIX}${buffer.toString('base64')}`;
        } catch {
            return null;
        }
    }

    async preview(input: { fileBuffer?: Buffer; dataUrl?: string; keepOriginal?: boolean }): Promise<PreviewSignatureResult> {
        const rawBuffer = extractSignatureBuffer(input);
        const kind = detectImageKind(rawBuffer);
        if (!kind) {
            throw new BadRequestException('Berkas bukan gambar PNG atau JPG yang valid');
        }
        const processed = await processSignatureImage(rawBuffer, { keepOriginal: Boolean(input.keepOriginal) });
        const origMime = kind === 'png' ? 'image/png' : 'image/jpeg';
        return {
            originalDataUrl: `data:${origMime};base64,${rawBuffer.toString('base64')}`,
            cleanedDataUrl: `${PNG_DATA_URL_PREFIX}${processed.buffer.toString('base64')}`,
            originalSizeBytes: processed.originalSizeBytes,
            sizeBytes: processed.sizeBytes,
            width: processed.width,
            height: processed.height,
            bgRemoved: processed.bgRemoved,
            cropped: processed.cropped,
            resized: processed.resized,
        };
    }

    async saveSignature(
        userId: string,
        input: { fileBuffer?: Buffer; dataUrl?: string; keepOriginal?: boolean },
        request?: Request,
    ): Promise<SaveSignatureResult> {
        const user = await this.userRepo.findOne({ where: { id: userId } });
        if (!user) throw new NotFoundException('User tidak ditemukan');

        const rawBuffer = extractSignatureBuffer(input);
        const processed: ProcessedSignature = await processSignatureImage(rawBuffer, {
            keepOriginal: Boolean(input.keepOriginal),
        });

        const dir = this.dirPath();
        await fs.mkdir(dir, { recursive: true });
        const filename = `${userId}-${randomUUID()}.png`;
        const nextFilePath = resolve(dir, filename);
        const relativePath = `${USER_SIGNATURES_DIR}/${filename}`;
        await fs.writeFile(nextFilePath, processed.buffer);

        const oldPath = this.resolveSafeFile(user.signaturePath);
        const updatedAt = new Date();
        user.signaturePath = relativePath;
        user.signatureUpdatedAt = updatedAt;

        try {
            await this.userRepo.save(user);
        } catch (err) {
            await fs.unlink(nextFilePath).catch(() => undefined);
            throw err;
        }

        if (oldPath && oldPath !== nextFilePath) {
            await fs.unlink(oldPath).catch((err) => {
                this.logger.warn(`Failed removing previous signature file ${oldPath}: ${err?.message ?? err}`);
            });
        }

        this.auditService?.logAsync({
            userId,
            action: AuditAction.USER_SIGNATURE_UPDATE,
            entityType: 'User',
            entityId: userId,
            description: 'Updated personal saved signature',
            newValue: {
                width: processed.width,
                height: processed.height,
                sizeBytes: processed.sizeBytes,
                bgRemoved: processed.bgRemoved,
                cropped: processed.cropped,
                resized: processed.resized,
                keepOriginal: Boolean(input.keepOriginal),
            },
            request,
        });

        return {
            hasSignature: true,
            updatedAt: updatedAt.toISOString(),
            sizeBytes: processed.sizeBytes,
            width: processed.width,
            height: processed.height,
            originalSizeBytes: processed.originalSizeBytes,
            bgRemoved: processed.bgRemoved,
            cropped: processed.cropped,
            resized: processed.resized,
        };
    }

    async deleteSignature(userId: string, request?: Request): Promise<{ deleted: boolean }> {
        const user = await this.userRepo.findOne({ where: { id: userId } });
        if (!user) throw new NotFoundException('User tidak ditemukan');
        const oldPath = this.resolveSafeFile(user.signaturePath);
        const hadSignature = Boolean(user.signaturePath);

        user.signaturePath = null;
        user.signatureUpdatedAt = null;
        await this.userRepo.save(user);

        if (oldPath) {
            await fs.unlink(oldPath).catch((err) => {
                this.logger.warn(`Failed deleting signature file ${oldPath}: ${err?.message ?? err}`);
            });
        }

        if (hadSignature) {
            this.auditService?.logAsync({
                userId,
                action: AuditAction.USER_SIGNATURE_DELETE,
                entityType: 'User',
                entityId: userId,
                description: 'Deleted personal saved signature',
                request,
            });
        }

        return { deleted: hadSignature };
    }

    /**
     * Validates/resolves the static PNG snapshot WITHOUT mutating the user's profile yet.
     * Callers inside DB transactions run this first, commit their transaction, then invoke `commitSavedSignatureIfRequested`.
     */
    async prepareSigningSnapshot(params: {
        userId: string;
        signatureData?: string;
        useSavedSignature?: boolean;
        signatureSource?: SignatureSource;
        saveForNext?: boolean;
    }): Promise<{ signatureData: string; source: SignatureSource; shouldSaveForNext: boolean }> {
        if (params.useSavedSignature) {
            const saved = await this.getAsDataUrl(params.userId);
            if (!saved) {
                throw new BadRequestException('Anda belum memiliki tanda tangan tersimpan');
            }
            return { signatureData: saved, source: 'saved', shouldSaveForNext: false };
        }

        const rawDataUrl = params.signatureData?.trim() ?? '';
        if (!rawDataUrl) {
            throw new BadRequestException('Tanda tangan wajib diisi');
        }
        const rawBuf = extractSignatureBuffer({ dataUrl: rawDataUrl });
        if (rawBuf.length > SIGNATURE_MAX_INPUT_BYTES) {
            throw new BadRequestException('Ukuran gambar tanda tangan maksimal 2 MB');
        }
        const processed = await processSignatureImage(rawBuf, { keepOriginal: params.signatureSource === 'draw' });
        const snapshotDataUrl = `${PNG_DATA_URL_PREFIX}${processed.buffer.toString('base64')}`;
        const source: SignatureSource = params.signatureSource === 'upload' ? 'upload' : 'draw';

        return {
            signatureData: snapshotDataUrl,
            source,
            shouldSaveForNext: Boolean(params.saveForNext),
        };
    }

    /** Persists a previously prepared snapshot to the user profile (best-effort after main commit). */
    async commitSavedSignatureIfRequested(params: {
        userId: string;
        signatureData: string;
        shouldSaveForNext: boolean;
        request?: Request;
    }): Promise<boolean> {
        if (!params.shouldSaveForNext) return false;
        await this.saveSignature(
            params.userId,
            { dataUrl: params.signatureData, keepOriginal: true },
            params.request,
        );
        return true;
    }

    /**
     * Resolves the static PNG snapshot for signing a request/approval/fulfillment/install.
     * When `useSavedSignature` is true, copies the signer's saved file as a PNG data URL.
     * Otherwise validates/normalizes the submitted image and optionally stores it when `saveForNext` is true.
     */
    async resolveSigningSnapshot(params: {
        userId: string;
        signatureData?: string;
        useSavedSignature?: boolean;
        signatureSource?: SignatureSource;
        saveForNext?: boolean;
        request?: Request;
    }): Promise<{ signatureData: string; source: SignatureSource; savedForNext: boolean }> {
        const prepared = await this.prepareSigningSnapshot(params);
        const savedForNext = await this.commitSavedSignatureIfRequested({
            userId: params.userId,
            signatureData: prepared.signatureData,
            shouldSaveForNext: prepared.shouldSaveForNext,
            request: params.request,
        });
        return { signatureData: prepared.signatureData, source: prepared.source, savedForNext };
    }
}
