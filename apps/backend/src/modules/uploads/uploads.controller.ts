import {
    Controller,
    Post,
    UseInterceptors,
    UploadedFiles,
    BadRequestException,
    UseGuards,
} from '@nestjs/common';
import { promises as fs } from 'fs';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiOperation, ApiResponse, ApiConsumes, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/infrastructure/guards/jwt-auth.guard';
import { MULTER_OPTIONS, FILE_SIZE_LIMITS } from '../../shared/core/config/upload.config';
import { validateUploadedImageContent } from '../../shared/core/validators/magic-bytes.validator';

@ApiTags('Uploads')
@ApiBearerAuth()
@Controller('uploads')
export class UploadsController {
    @Post()
    @UseGuards(JwtAuthGuard)
    @UseInterceptors(
        FilesInterceptor('files', 10, {
            ...MULTER_OPTIONS.image,
            limits: { fileSize: FILE_SIZE_LIMITS.IMAGE },
        }),
    )
    @ApiOperation({ summary: 'Upload multiple image files' })
    @ApiConsumes('multipart/form-data')
    @ApiResponse({ status: 201, description: 'Files uploaded successfully.' })
    @ApiResponse({ status: 400, description: 'Invalid file type or size.' })
    @ApiResponse({ status: 429, description: 'Too many upload requests.' })
    async uploadFiles(@UploadedFiles() files: Array<Express.Multer.File>) {
        if (!files || files.length === 0) {
            throw new BadRequestException('No files uploaded');
        }
        const results = await Promise.all(files.map((file) => validateUploadedImageContent(file)));
        if (results.some((ok) => !ok)) {
            await Promise.all(files.map((file) => (file.path ? fs.unlink(file.path).catch(() => undefined) : Promise.resolve())));
            throw new BadRequestException('Uploaded file is not a valid image');
        }

        const urls = files.map((file) => `/uploads/${file.filename}`);
        return {
            success: true,
            urls,
            count: files.length,
        };
    }
}
