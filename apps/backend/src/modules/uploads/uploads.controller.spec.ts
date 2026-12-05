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

    it('accepts valid image magic bytes and returns /uploads/ paths', async () => {
        const path = join(dir, 'ok.png');
        writeFileSync(path, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
        const res = await controller.uploadFiles([{ filename: 'ok.png', originalname: 'ok.png', path } as Express.Multer.File]);
        expect(res).toEqual({ success: true, urls: ['/uploads/ok.png'], count: 1 });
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
