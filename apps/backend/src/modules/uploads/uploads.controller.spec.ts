import { BadRequestException } from '@nestjs/common';
import { mkdtempSync, existsSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { UploadsController } from './uploads.controller';

describe('UploadsController', () => {
    const controller = new UploadsController();
    let dir: string;

    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), 'idesk-uploads-'));
    });

    afterEach(() => {
        rmSync(dir, { recursive: true, force: true });
    });

    it('accepts valid image content and returns /uploads/ paths', async () => {
        const sharp = require('sharp');
        const validPng: Buffer = await sharp({
            create: { width: 1, height: 1, channels: 4, background: { r: 0, g: 128, b: 255, alpha: 1 } },
        }).png().toBuffer();
        const path = join(dir, 'ok.png');
        writeFileSync(path, validPng);
        const res = await controller.uploadFiles([{ filename: 'ok.png', originalname: 'ok.png', path } as Express.Multer.File]);
        expect(res).toEqual({ success: true, urls: ['/uploads/ok.png'], count: 1 });
    });

    it('rejects truncated/malformed PNG that only spoofs magic bytes and deletes the stored file', async () => {
        const path = join(dir, 'trunc.png');
        writeFileSync(path, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
        await expect(
            controller.uploadFiles([{ filename: 'trunc.png', originalname: 'trunc.png', path } as Express.Multer.File]),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(existsSync(path)).toBe(false);
    });

    it('rejects non-image content disguised with an image extension and deletes the stored file', async () => {
        const path = join(dir, 'fake.png');
        writeFileSync(path, Buffer.from('MZ not a png'));
        await expect(
            controller.uploadFiles([{ filename: 'fake.png', originalname: 'fake.png', path } as Express.Multer.File]),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(existsSync(path)).toBe(false);
    });
});
