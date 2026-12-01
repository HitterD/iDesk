import { BadRequestException } from '@nestjs/common';

// eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-explicit-any
let sharp: any;
try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    sharp = require('sharp');
} catch {
    sharp = null;
}

export const SIGNATURE_MAX_INPUT_BYTES = 2 * 1024 * 1024; // 2 MB
export const SIGNATURE_MAX_WIDTH = 600;
export const SIGNATURE_MAX_HEIGHT = 240;
export const SIGNATURE_TARGET_BYTES = 200 * 1024; // 200 KB

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_MAGIC = [0xff, 0xd8, 0xff];
const DATA_URL_REGEX = /^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/]+={0,2})$/i;
const MAX_DIMENSION = 8000;
const CROP_PADDING = 8;

export interface ProcessedSignature {
    buffer: Buffer;
    width: number;
    height: number;
    sizeBytes: number;
    originalSizeBytes: number;
    bgRemoved: boolean;
    cropped: boolean;
    resized: boolean;
}

const startsWithBytes = (buf: Buffer, sig: readonly number[]): boolean =>
    buf.length >= sig.length && sig.every((b, i) => buf[i] === b);

/** Detects PNG or JPEG via actual header magic bytes (not file extension). */
export function detectImageKind(buf: Buffer): 'png' | 'jpeg' | null {
    if (startsWithBytes(buf, PNG_MAGIC)) return 'png';
    if (startsWithBytes(buf, JPEG_MAGIC)) return 'jpeg';
    return null;
}

/** Extracts raw image buffer from either a multer file buffer or a PNG/JPEG base64 data URL. */
export function extractSignatureBuffer(input: { fileBuffer?: Buffer; dataUrl?: string }): Buffer {
    if (input.fileBuffer) {
        if (input.fileBuffer.length === 0) throw new BadRequestException('Berkas tanda tangan kosong');
        if (input.fileBuffer.length > SIGNATURE_MAX_INPUT_BYTES) {
            throw new BadRequestException('Ukuran gambar tanda tangan maksimal 2 MB');
        }
        return input.fileBuffer;
    }
    const raw = input.dataUrl?.trim() ?? '';
    const match = DATA_URL_REGEX.exec(raw);
    if (!match) {
        throw new BadRequestException('Format tanda tangan harus PNG atau JPG');
    }
    const buf = Buffer.from(match[2], 'base64');
    if (buf.length === 0 || buf.length > SIGNATURE_MAX_INPUT_BYTES) {
        throw new BadRequestException('Ukuran gambar tanda tangan maksimal 2 MB');
    }
    return buf;
}

/** Validates PNG/JPEG magic bytes, optionally removes light background & crops to ink bounds, and scales to <=600x240 PNG <200KB. */
export async function processSignatureImage(
    inputBuffer: Buffer,
    options: { keepOriginal?: boolean } = {},
): Promise<ProcessedSignature> {
    if (!inputBuffer || inputBuffer.length === 0) {
        throw new BadRequestException('Berkas tanda tangan kosong');
    }
    if (inputBuffer.length > SIGNATURE_MAX_INPUT_BYTES) {
        throw new BadRequestException('Ukuran gambar tanda tangan maksimal 2 MB');
    }
    if (!detectImageKind(inputBuffer)) {
        throw new BadRequestException('Berkas bukan gambar PNG atau JPG yang valid');
    }
    if (!sharp) {
        throw new BadRequestException('Pemroses gambar tidak tersedia di server');
    }

    const meta = await sharp(inputBuffer).metadata().catch(() => null);
    if (!meta || (meta.format !== 'png' && meta.format !== 'jpeg')) {
        throw new BadRequestException('Berkas gambar rusak atau bukan PNG/JPG');
    }
    if (!meta.width || !meta.height || meta.width > MAX_DIMENSION || meta.height > MAX_DIMENSION) {
        throw new BadRequestException('Dimensi gambar tanda tangan tidak valid');
    }

    let bgRemoved = false;
    let cropped = false;
    let pipeline = sharp(inputBuffer).rotate().ensureAlpha();

    if (!options.keepOriginal) {
        const { data, info } = await pipeline.raw().toBuffer({ resolveWithObject: true });
        const cleaned = stripBackgroundAndCrop(data, info.width, info.height);
        bgRemoved = cleaned.bgRemoved;
        cropped = cleaned.cropped;
        pipeline = sharp(cleaned.rgba, {
            raw: { width: info.width, height: info.height, channels: 4 },
        }).extract(cleaned.extract);
    }

    const { buffer, width, height } = await encodeWithinTarget(pipeline);
    const resized = width < (meta.width ?? width) || height < (meta.height ?? height);

    return {
        buffer,
        width,
        height,
        sizeBytes: buffer.length,
        originalSizeBytes: inputBuffer.length,
        bgRemoved,
        cropped,
        resized,
    };
}

function stripBackgroundAndCrop(rgba: Buffer, width: number, height: number) {
    const corners = [0, width - 1, (height - 1) * width, height * width - 1];
    let opaqueLightSum = 0;
    let opaqueLightCount = 0;
    let transparentCorners = 0;

    for (const idx of corners) {
        const p = idx * 4;
        if (rgba[p + 3] <= 24) {
            transparentCorners++;
            continue;
        }
        const lum = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
        if (lum > 165) {
            opaqueLightSum += lum;
            opaqueLightCount++;
        }
    }

    const bgLum = opaqueLightCount > 0 && transparentCorners < 4 ? opaqueLightSum / opaqueLightCount : null;
    const bgRemoved = bgLum !== null;

    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;

    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const p = (y * width + x) * 4;
            let alpha = rgba[p + 3];
            if (bgLum !== null && alpha > 0) {
                const lum = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
                if (lum > bgLum - 32) {
                    alpha = 0;
                } else if (lum > bgLum - 70) {
                    alpha = Math.round(alpha * ((bgLum - 32 - lum) / 38));
                }
                rgba[p + 3] = alpha;
            }
            if (alpha > 16) {
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            }
        }
    }

    if (maxX < minX || maxY < minY) {
        throw new BadRequestException('Gambar tanda tangan kosong atau tidak memiliki goresan yang jelas');
    }

    const left = Math.max(0, minX - CROP_PADDING);
    const top = Math.max(0, minY - CROP_PADDING);
    const right = Math.min(width - 1, maxX + CROP_PADDING);
    const bottom = Math.min(height - 1, maxY + CROP_PADDING);
    const cropWidth = right - left + 1;
    const cropHeight = bottom - top + 1;
    const cropped = cropWidth < width || cropHeight < height;

    return {
        rgba,
        bgRemoved,
        cropped,
        extract: { left, top, width: cropWidth, height: cropHeight },
    };
}

async function encodeWithinTarget(pipeline: any): Promise<{ buffer: Buffer; width: number; height: number }> {
    const baseBuffer = await pipeline.png().toBuffer();
    const candidates: Array<{ w: number; h: number; palette: boolean }> = [
        { w: SIGNATURE_MAX_WIDTH, h: SIGNATURE_MAX_HEIGHT, palette: false },
        { w: SIGNATURE_MAX_WIDTH, h: SIGNATURE_MAX_HEIGHT, palette: true },
        { w: 480, h: 192, palette: true },
        { w: 360, h: 144, palette: true },
    ];

    for (const candidate of candidates) {
        const result = await sharp(baseBuffer)
            .resize(candidate.w, candidate.h, { fit: 'inside', withoutEnlargement: true })
            .png({ compressionLevel: 9, palette: candidate.palette, effort: 10 })
            .toBuffer({ resolveWithObject: true });

        if (result.data.length <= SIGNATURE_TARGET_BYTES || candidate === candidates[candidates.length - 1]) {
            return {
                buffer: result.data,
                width: result.info.width,
                height: result.info.height,
            };
        }
    }

    throw new BadRequestException('Gagal memproses gambar tanda tangan');
}
