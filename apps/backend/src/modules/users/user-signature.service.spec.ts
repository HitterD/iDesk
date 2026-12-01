import { BadRequestException, NotFoundException } from '@nestjs/common';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const sharp = require('sharp');
import { AuditAction } from '../audit/entities/audit-log.entity';
import { User } from './entities/user.entity';
import { UserSignatureService } from './user-signature.service';

async function samplePng(color = '#1e293b'): Promise<Buffer> {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120">
        <rect width="100%" height="100%" fill="#ffffff"/>
        <path d="M 30 70 Q 140 20 270 80" fill="none" stroke="${color}" stroke-width="8" stroke-linecap="round"/>
    </svg>`;
    return sharp(Buffer.from(svg)).png().toBuffer();
}

describe('UserSignatureService', () => {
    let uploadDir: string;
    let prevUploadDir: string | undefined;
    let users: Map<string, User>;
    let userRepo: any;
    let auditService: { logAsync: jest.Mock };
    let service: UserSignatureService;

    beforeEach(() => {
        uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sig-svc-'));
        prevUploadDir = process.env.UPLOAD_DIR;
        process.env.UPLOAD_DIR = uploadDir;

        users = new Map([
            ['u-owner', Object.assign(new User(), { id: 'u-owner', signaturePath: null, signatureUpdatedAt: null })],
            ['u-other', Object.assign(new User(), { id: 'u-other', signaturePath: null, signatureUpdatedAt: null })],
        ]);
        userRepo = {
            findOne: jest.fn(async ({ where: { id } }: any) => users.get(id) ?? null),
            save: jest.fn(async (u: User) => {
                users.set(u.id, u);
                return u;
            }),
        };
        auditService = { logAsync: jest.fn() };
        service = new UserSignatureService(userRepo, auditService as any);
    });

    afterEach(() => {
        if (prevUploadDir === undefined) delete process.env.UPLOAD_DIR;
        else process.env.UPLOAD_DIR = prevUploadDir;
        fs.rmSync(uploadDir, { recursive: true, force: true });
    });

    it('saves, reads, replaces (removing old file), and deletes owner signature with audit logs', async () => {
        const png1 = await samplePng('#0f172a');
        const req = { ip: '10.1.2.3' } as any;

        const saved1 = await service.saveSignature('u-owner', { fileBuffer: png1 }, req);
        expect(saved1.hasSignature).toBe(true);
        expect(saved1.bgRemoved).toBe(true);
        const firstPath = path.join(uploadDir, users.get('u-owner')!.signaturePath!);
        expect(fs.existsSync(firstPath)).toBe(true);
        expect(auditService.logAsync).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: 'u-owner',
                action: AuditAction.USER_SIGNATURE_UPDATE,
                request: req,
            }),
        );

        // Other user cannot read owner's signature
        await expect(service.getOwnerSignatureFile('u-other')).rejects.toThrow(NotFoundException);

        // Replace deletes previous file
        const png2 = await samplePng('#1d4ed8');
        await service.saveSignature('u-owner', { fileBuffer: png2 }, req);
        const secondPath = path.join(uploadDir, users.get('u-owner')!.signaturePath!);
        expect(fs.existsSync(secondPath)).toBe(true);
        expect(fs.existsSync(firstPath)).toBe(false);

        // Delete clears entity and file
        const del = await service.deleteSignature('u-owner', req);
        expect(del.deleted).toBe(true);
        expect(fs.existsSync(secondPath)).toBe(false);
        expect(users.get('u-owner')!.signaturePath).toBeNull();
        expect(auditService.logAsync).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: 'u-owner',
                action: AuditAction.USER_SIGNATURE_DELETE,
                request: req,
            }),
        );
    });

    it('resolves saved signature snapshot independently and optionally saves new draw/upload for next time', async () => {
        const png = await samplePng();
        await service.saveSignature('u-owner', { fileBuffer: png });

        const snap = await service.resolveSigningSnapshot({
            userId: 'u-owner',
            useSavedSignature: true,
        });
        expect(snap.source).toBe('saved');
        expect(snap.savedForNext).toBe(false);
        expect(snap.signatureData).toMatch(/^data:image\/png;base64,/);

        // Missing saved signature fails fast
        await expect(
            service.resolveSigningSnapshot({ userId: 'u-other', useSavedSignature: true }),
        ).rejects.toThrow(BadRequestException);

        // Draw/upload with saveForNext stores it on the user profile and returns snapshot
        const uploadPng = await samplePng('#0f766e');
        const uploadDataUrl = `data:image/png;base64,${uploadPng.toString('base64')}`;
        const savedNext = await service.resolveSigningSnapshot({
            userId: 'u-other',
            signatureData: uploadDataUrl,
            signatureSource: 'upload',
            saveForNext: true,
        });
        expect(savedNext.source).toBe('upload');
        expect(savedNext.savedForNext).toBe(true);
        expect((await service.getMetadata('u-other')).hasSignature).toBe(true);
    });
});
