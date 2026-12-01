import { BadRequestException } from '@nestjs/common';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const sharp = require('sharp');
import {
    detectImageKind,
    extractSignatureBuffer,
    processSignatureImage,
    SIGNATURE_MAX_HEIGHT,
    SIGNATURE_MAX_INPUT_BYTES,
    SIGNATURE_MAX_WIDTH,
    SIGNATURE_TARGET_BYTES,
} from './signature-processor';

async function createWhiteBgSignaturePng(width = 900, height = 400): Promise<Buffer> {
    const svg = `
        <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
            <rect width="100%" height="100%" fill="#ffffff"/>
            <path d="M 180 200 Q 320 110 460 220 T 700 180" fill="none" stroke="#1e293b" stroke-width="10" stroke-linecap="round"/>
        </svg>
    `;
    return sharp(Buffer.from(svg)).png().toBuffer();
}

describe('signature-processor', () => {
    it('detects PNG and JPEG magic bytes and rejects arbitrary files', async () => {
        const png = await createWhiteBgSignaturePng(200, 100);
        const jpeg = await sharp(png).jpeg().toBuffer();

        expect(detectImageKind(png)).toBe('png');
        expect(detectImageKind(jpeg)).toBe('jpeg');
        expect(detectImageKind(Buffer.from('MZfake-exe-content'))).toBeNull();
    });

    it('rejects empty buffers, oversized inputs (>2MB), and non-image payloads', async () => {
        await expect(processSignatureImage(Buffer.alloc(0))).rejects.toThrow(BadRequestException);
        await expect(processSignatureImage(Buffer.alloc(SIGNATURE_MAX_INPUT_BYTES + 1, 0xff))).rejects.toThrow(
            BadRequestException,
        );
        await expect(processSignatureImage(Buffer.from('not-an-image-at-all'))).rejects.toThrow(BadRequestException);
    });

    it('removes white background, crops to signature ink bounds, scales to <=600x240 and <200KB PNG', async () => {
        const input = await createWhiteBgSignaturePng(1000, 480);
        const result = await processSignatureImage(input);

        expect(result.bgRemoved).toBe(true);
        expect(result.cropped).toBe(true);
        expect(result.width).toBeLessThanOrEqual(SIGNATURE_MAX_WIDTH);
        expect(result.height).toBeLessThanOrEqual(SIGNATURE_MAX_HEIGHT);
        expect(result.sizeBytes).toBeLessThanOrEqual(SIGNATURE_TARGET_BYTES);

        const outMeta = await sharp(result.buffer).metadata();
        expect(outMeta.format).toBe('png');

        // Corner pixels must be transparent (alpha = 0)
        const { data } = await sharp(result.buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        expect(data[3]).toBe(0);
    });

    it('rejects completely blank white images with no ink strokes', async () => {
        const blank = await sharp({
            create: { width: 300, height: 120, channels: 3, background: { r: 255, g: 255, b: 255 } },
        })
            .png()
            .toBuffer();

        await expect(processSignatureImage(blank)).rejects.toThrow(BadRequestException);
    });

    it('supports keepOriginal mode while still normalizing oversized images into PNG <200KB', async () => {
        const input = await createWhiteBgSignaturePng(900, 400);
        const jpegInput = await sharp(input).flatten({ background: '#ffffff' }).jpeg({ quality: 90 }).toBuffer();
        const result = await processSignatureImage(jpegInput, { keepOriginal: true });

        expect(result.bgRemoved).toBe(false);
        expect(result.cropped).toBe(false);
        expect(result.width).toBeLessThanOrEqual(SIGNATURE_MAX_WIDTH);
        expect(result.height).toBeLessThanOrEqual(SIGNATURE_MAX_HEIGHT);
        expect(result.sizeBytes).toBeLessThanOrEqual(SIGNATURE_TARGET_BYTES);
    });

    it('extracts valid base64 PNG/JPEG data URLs and rejects invalid formats', async () => {
        const png = await createWhiteBgSignaturePng(160, 80);
        const dataUrl = `data:image/png;base64,${png.toString('base64')}`;

        expect(extractSignatureBuffer({ dataUrl }).equals(png)).toBe(true);
        expect(() => extractSignatureBuffer({ dataUrl: 'data:image/svg+xml;base64,PHN2Zz4=' })).toThrow(
            BadRequestException,
        );
    });
});
