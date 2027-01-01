import {
    Controller,
    Post,
    Body,
    UseGuards,
    Get,
    UseInterceptors,
    UploadedFile,
    Req,
    Res,
    Patch,
    Put,
    Param,
    Delete,
    Query,
    Optional,
    HttpCode,
    BadRequestException,
    ServiceUnavailableException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { UsersService } from './users.service';
import { UserSignatureService } from './user-signature.service';
import { SIGNATURE_MAX_INPUT_BYTES } from './signature-processor';
import { SaveSignatureDto } from './dto/save-signature.dto';
import { validateFileMagicBytes } from '../../shared/core/validators/magic-bytes.validator';
import { CreateAgentDto } from './dto/create-agent.dto';
import { CreateUserDto } from './dto/create-user.dto';
import { JwtAuthGuard } from '../auth/infrastructure/guards/jwt-auth.guard';
import { RolesGuard } from '../../shared/core/guards/roles.guard';
import { Roles } from '../../shared/core/decorators/roles.decorator';
import { UserRole } from './enums/user-role.enum';
import { UpdateUserDto } from './dto/update-user.dto';
import { UpdateUserRoleDto } from './dto/update-user-role.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { ChangeEmailDto } from './dto/change-email.dto';
import { UserPaginationDto } from './dto/user-pagination.dto';
import { ExportSelectedUsersDto, ExportUsersQueryDto, type UserExportFormat } from './dto/export-users.dto';
import type { UserListFilterOptions } from './user-list-filter.util';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { ApiTags, ApiOperation, ApiResponse, ApiConsumes, ApiBody, ApiQuery } from '@nestjs/swagger';
import { MULTER_OPTIONS } from '../../shared/core/config/upload.config';
import { CacheService } from '../../shared/core/cache/cache.service';
import { toRequesterIds } from '../ticketing/utils/ticket-person-filter.util';
import { isCrossSiteRole } from '../../shared/core/utils/site-scope.util';
import { effectiveQueue, isDevQueue } from '../ticketing/services/ticket-dev-queue.helper';

const SIGNATURE_UPLOAD_OPTIONS = {
    storage: memoryStorage(),
    limits: { fileSize: SIGNATURE_MAX_INPUT_BYTES },
    fileFilter: (
        _req: unknown,
        file: { originalname?: string; mimetype?: string },
        cb: (err: Error | null, accept: boolean) => void,
    ) => {
        const name = (file.originalname ?? '').toLowerCase();
        const okExt = name.endsWith('.png') || name.endsWith('.jpg') || name.endsWith('.jpeg');
        const okMime = ['image/png', 'image/jpeg', 'image/jpg'].includes((file.mimetype ?? '').toLowerCase());
        if (okExt && okMime) cb(null, true);
        else cb(new BadRequestException('Format berkas tanda tangan harus PNG atau JPG (maks 2 MB)'), false);
    },
};

@ApiTags('Users')
@Controller('users')
export class UsersController {
    constructor(
        private readonly usersService: UsersService,
        private readonly cacheService: CacheService,
        @Optional() private readonly eventEmitter?: EventEmitter2,
        @Optional() private readonly userSignatureService?: UserSignatureService,
    ) { }

    private signatureService(): UserSignatureService {
        if (!this.userSignatureService) throw new ServiceUnavailableException('Signature service unavailable');
        return this.userSignatureService;
    }

    @Get('me')
    @UseGuards(JwtAuthGuard)
    @ApiOperation({ summary: 'Get current user profile' })
    @ApiResponse({ status: 200, description: 'Return current user profile.' })
    async getProfile(@Req() req: any) {
        const userId = req.user.userId;
        return this.usersService.findById(userId);
    }

    @Post('me/acknowledge-guidebook')
    @UseGuards(JwtAuthGuard)
    @ApiOperation({ summary: 'Acknowledge portal guidebook reading' })
    @ApiResponse({ status: 200, description: 'Guidebook acknowledged successfully.' })
    async acknowledgeGuidebook(@Req() req: any) {
        const userId = req.user.userId;
        return this.usersService.acknowledgeGuidebook(userId);
    }

    /**
     * Self-service profile update. Bound to UpdateProfileDto, not UpdateUserDto:
     * the global ValidationPipe runs `forbidNonWhitelisted`, so `role`, `siteId`
     * and `isActive` are rejected with 400 instead of reaching the repository.
     * Email is excluded here and handled by PATCH me/email, which requires the
     * current password.
     */
    @Patch('me')
    @UseGuards(JwtAuthGuard)
    @ApiOperation({ summary: 'Update own profile' })
    @ApiResponse({ status: 200, description: 'Profile updated successfully.' })
    @ApiResponse({ status: 403, description: 'Name, department or job title change on an HRIS-linked account.' })
    async updateProfile(@Req() req: any, @Body() updateProfileDto: UpdateProfileDto) {
        const userId = req.user.userId;
        return this.usersService.updateOwnProfile(userId, updateProfileDto);
    }

    @Patch('me/email')
    @UseGuards(JwtAuthGuard)
    @ApiOperation({ summary: 'Change own email address (requires current password)' })
    @ApiResponse({ status: 200, description: 'Email changed successfully.' })
    @ApiResponse({ status: 400, description: 'Current password is incorrect.' })
    @ApiResponse({ status: 409, description: 'Email already in use.' })
    async changeOwnEmail(@Req() req: any, @Body() dto: ChangeEmailDto) {
        return this.usersService.changeOwnEmail(req.user.userId, dto.newEmail, dto.currentPassword, req);
    }

    @Get('me/signature/meta')
    @UseGuards(JwtAuthGuard)
    @ApiOperation({ summary: 'Get current user saved signature metadata' })
    async getMySignatureMeta(@Req() req: any) {
        return this.signatureService().getMetadata(req.user.userId);
    }

    @Get('me/signature')
    @UseGuards(JwtAuthGuard)
    @ApiOperation({ summary: 'Download current user private saved signature PNG' })
    async getMySignature(@Req() req: any, @Res() res: Response) {
        const { buffer } = await this.signatureService().getOwnerSignatureFile(req.user.userId);
        res.set({
            'Content-Type': 'image/png',
            'Content-Length': buffer.length.toString(),
            'Cache-Control': 'private, no-store',
        });
        return res.send(buffer);
    }

    @Post('me/signature/preview')
    @UseGuards(JwtAuthGuard)
    @UseInterceptors(FileInterceptor('file', SIGNATURE_UPLOAD_OPTIONS))
    @ApiConsumes('multipart/form-data')
    @ApiOperation({ summary: 'Preview auto-cleaned signature before saving' })
    async previewMySignature(
        @UploadedFile() file: Express.Multer.File | undefined,
        @Body() dto: SaveSignatureDto,
    ) {
        if (file && !validateFileMagicBytes(file)) {
            throw new BadRequestException('Magic bytes berkas tidak cocok dengan PNG atau JPG');
        }
        return this.signatureService().preview({
            fileBuffer: file?.buffer,
            dataUrl: dto.dataUrl,
            keepOriginal: dto.keepOriginal,
        });
    }

    @Put('me/signature')
    @UseGuards(JwtAuthGuard)
    @UseInterceptors(FileInterceptor('file', SIGNATURE_UPLOAD_OPTIONS))
    @ApiConsumes('multipart/form-data')
    @ApiOperation({ summary: 'Save or replace current user private signature' })
    async saveMySignature(
        @Req() req: any,
        @UploadedFile() file: Express.Multer.File | undefined,
        @Body() dto: SaveSignatureDto,
    ) {
        if (file && !validateFileMagicBytes(file)) {
            throw new BadRequestException('Magic bytes berkas tidak cocok dengan PNG atau JPG');
        }
        return this.signatureService().saveSignature(
            req.user.userId,
            {
                fileBuffer: file?.buffer,
                dataUrl: dto.dataUrl,
                keepOriginal: dto.keepOriginal,
            },
            req,
        );
    }

    @Delete('me/signature')
    @UseGuards(JwtAuthGuard)
    @ApiOperation({ summary: 'Delete current user saved signature' })
    async deleteMySignature(@Req() req: any) {
        return this.signatureService().deleteSignature(req.user.userId, req);
    }

    @Post('change-password')
    @UseGuards(JwtAuthGuard)
    @ApiOperation({ summary: 'Change password' })
    @ApiResponse({ status: 200, description: 'Password changed successfully.' })
    async changePassword(
        @Req() req: any,
        @Body() body: { currentPassword: string; newPassword: string },
    ) {
        const userId = req.user.userId;
        return this.usersService.changePassword(userId, body.currentPassword, body.newPassword);
    }

    @Post('agents')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(UserRole.ADMIN)
    @ApiOperation({ summary: 'Create a new agent' })
    @ApiResponse({ status: 201, description: 'The agent has been successfully created.' })
    @ApiResponse({ status: 403, description: 'Forbidden.' })
    async createAgent(@Body() createAgentDto: CreateAgentDto) {
        return this.usersService.createAgent(createAgentDto);
    }

    @Post()
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(UserRole.ADMIN)
    @ApiOperation({ summary: 'Create a new user (Admin)' })
    @ApiResponse({ status: 201, description: 'User created successfully.' })
    async createUser(@Body() createUserDto: CreateUserDto) {
        return this.usersService.createUser(createUserDto);
    }

    @Post('avatar')
    @UseGuards(JwtAuthGuard)
    @UseInterceptors(FileInterceptor('file', MULTER_OPTIONS.avatar))
    @ApiOperation({ summary: 'Upload user avatar' })
    @ApiConsumes('multipart/form-data')
    @ApiResponse({ status: 201, description: 'Avatar uploaded successfully.' })
    @ApiResponse({ status: 400, description: 'Invalid file type or size.' })
    async uploadAvatar(@Req() req: any, @UploadedFile() file: Express.Multer.File) {
        const userId = req.user.userId;
        const avatarUrl = `/uploads/avatars/${file.filename}`;
        const updated = await this.usersService.updateAvatar(userId, avatarUrl, file.path);

        if (this.eventEmitter) {
            this.eventEmitter.emit('file.uploaded', {
                filePath: file.path,
                relativePath: `avatars/${file.filename}`,
                folder: 'avatars',
                filename: file.filename,
                originalName: file.originalname,
                size: file.size,
            });
        }

        return updated;
    }

    @Get('agents')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(
        UserRole.ADMIN,
        UserRole.AGENT,
        UserRole.AGENT_OPERATIONAL_SUPPORT,
        UserRole.AGENT_ORACLE,
        UserRole.AGENT_WEB_DEV,
        UserRole.AGENT_MOBILE_DEV,
        UserRole.AGENT_ADMIN,
        UserRole.MANAGER,
        UserRole.USER,
    )
    @ApiOperation({ summary: 'Get agents, optionally filtered by siteId, category, ticketType, assigneeRoles, or moduleSlug' })
    @ApiQuery({ name: 'siteId', required: false, description: 'Filter agents by site ID' })
    @ApiQuery({ name: 'category', required: false, description: 'Filter agents by ticket category' })
    @ApiQuery({ name: 'ticketType', required: false, description: 'Filter agents by ticket type' })
    @ApiQuery({ name: 'assigneeRoles', required: false, description: 'Comma-separated roles for assignee filtering' })
    @ApiQuery({ name: 'moduleSlug', required: false, description: 'Ticket module slug to match assigneeRoles template' })
    @ApiResponse({ status: 200, description: 'Return agents.' })
    async getAgents(
        @Query('siteId') siteId?: string,
        @Query('category') category?: string,
        @Query('ticketType') ticketType?: string,
        @Req() req?: any,
        @Query('assigneeRoles') assigneeRoles?: string,
        @Query('moduleSlug') moduleSlug?: string,
    ) {
        const rolesList = typeof assigneeRoles === 'string'
            ? assigneeRoles.split(',').map((r) => r.trim() as UserRole)
            : undefined;
        return this.usersService.getAgents(siteId, req?.user?.role, category, ticketType, rolesList, moduleSlug);
    }

    @Get('agents/stats')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(UserRole.ADMIN, UserRole.AGENT, UserRole.AGENT_OPERATIONAL_SUPPORT)
    @ApiOperation({ summary: 'Get agent performance statistics' })
    @ApiResponse({ status: 200, description: 'Return agent stats with ticket counts.' })
    async getAgentStats(@Query() query: UserPaginationDto) {
        return this.usersService.getAgentStats({
            search: query.search,
            siteCode: query.siteCode,
            role: query.role,
        });
    }

    @Get('technicians')
    @UseGuards(JwtAuthGuard)
    @ApiOperation({ summary: 'Get all technicians for dropdowns' })
    @ApiQuery({ name: 'siteId', required: false, description: 'Optional site ID filter' })
    @ApiResponse({ status: 200, description: 'Return list of technician {id, fullName}.' })
    async getTechnicians(@Req() req: any, @Query('siteId') querySiteId?: string) {
        const siteId: string | null = isCrossSiteRole(req.user?.role) ? (querySiteId ?? null) : (req.user?.siteId ?? null);
        return this.usersService.getTechnicians(siteId);
    }

    @Get('requesters')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(
        UserRole.ADMIN,
        UserRole.MANAGER,
        UserRole.AGENT,
        UserRole.AGENT_OPERATIONAL_SUPPORT,
        UserRole.AGENT_ORACLE,
        UserRole.AGENT_WEB_DEV,
        UserRole.AGENT_MOBILE_DEV,
        UserRole.AGENT_ADMIN,
    )
    @ApiOperation({ summary: 'Search active users for the Pemohon ticket filter (scoped to authorized ticket visibility)' })
    @ApiQuery({ name: 'q', required: false, description: 'Name, email, or department fragment' })
    @ApiQuery({ name: 'limit', required: false, description: 'Max 50, default 20' })
    @ApiQuery({ name: 'siteId', required: false, description: 'Cross-site roles only' })
    @ApiQuery({ name: 'ids', required: false, description: 'Comma-separated user IDs (resolve names of selected filters)' })
    @ApiQuery({ name: 'queue', required: false, enum: ['oracle', 'web-dev', 'mobile-dev'], description: 'Dev queue scope (Oracle/Web/Mobile)' })
    async searchRequesters(
        @Req() req: any,
        @Query('q') q?: string,
        @Query('limit') limit?: string,
        @Query('siteId') siteId?: string,
        @Query('ids') ids?: string,
        @Query('queue') queue?: string,
    ) {
        const role = req.user?.role as UserRole | undefined;
        const crossSite = isCrossSiteRole(role);
        const authorizedQueue = role ? effectiveQueue(queue, role) : undefined;
        const parsed = Number.parseInt(limit ?? '', 10);
        return this.usersService.searchRequesters({
            q,
            limit: Number.isNaN(parsed) ? undefined : parsed,
            role,
            siteId: crossSite ? (siteId ?? null) : (req.user?.siteId ?? null),
            crossSite,
            queue: isDevQueue(authorizedQueue) ? authorizedQueue : undefined,
            ids: toRequesterIds(ids),
        });
    }

    @Get('approvers')
    @UseGuards(JwtAuthGuard)
    @ApiOperation({ summary: 'Get all active users for approval selection, optionally excluding a user by ID' })
    @ApiQuery({ name: 'exclude', required: false, description: 'User ID to exclude (e.g. current requester)' })
    async getApprovers(@Query('exclude') excludeId?: string) {
        return this.usersService.getApprovers(excludeId);
    }

    @Get()
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(UserRole.ADMIN)
    @ApiOperation({ summary: 'Get all users with pagination' })
    @ApiQuery({ name: 'page', required: false, type: Number, description: 'Page number (default: 1)' })
    @ApiQuery({ name: 'limit', required: false, type: Number, description: 'Items per page (default: 20, max: 200)' })
    @ApiQuery({ name: 'search', required: false, description: 'Search by name or email' })
    @ApiQuery({ name: 'siteCode', required: false, description: 'Filter by site code (SPJ, KRW, SKD, SMG, JTB)' })
    @ApiQuery({ name: 'role', required: false, enum: ['ADMIN', 'AGENT', 'USER', 'AGENT_ADMIN', 'AGENT_OPERATIONAL_SUPPORT', 'AGENT_ORACLE', 'MANAGER'], description: 'Filter by role' })
    @ApiQuery({ name: 'sortBy', required: false, description: 'Sort field (fullName, email, createdAt, role, access, site, lastActiveAt)' })
    @ApiQuery({ name: 'sortOrder', required: false, enum: ['ASC', 'DESC'], description: 'Sort order' })
    @ApiResponse({ status: 200, description: 'Return paginated users.' })
    async findAll(@Query() query: UserPaginationDto) {
        return this.usersService.findAll({ ...query, withSegmentCounts: query.withSegmentCounts === 'true' });
    }

    @Post('import')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(UserRole.ADMIN)
    @UseInterceptors(FileInterceptor('file', MULTER_OPTIONS.csv))
    @ApiOperation({ summary: 'Import users from CSV. Pass ?upsert=true to update existing users.' })
    @ApiConsumes('multipart/form-data')
    @ApiBody({
        schema: {
            type: 'object',
            properties: {
                file: {
                    type: 'string',
                    format: 'binary',
                },
            },
        },
    })
    @ApiResponse({ status: 201, description: 'Users imported successfully.' })
    @ApiResponse({ status: 400, description: 'Invalid file type or size.' })
    async importUsers(
        @UploadedFile() file: Express.Multer.File,
        @Query('upsert') upsert?: string,
    ) {
        return this.usersService.importUsers(file, upsert === 'true');
    }


    @Get('import-template')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(UserRole.ADMIN)
    @ApiOperation({ summary: 'Download import template XLSX' })
    @ApiResponse({ status: 200, description: 'Template XLSX file.' })
    async getImportTemplate(@Res() res: Response) {
        const template = await this.usersService.generateImportTemplate();
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename=${template.filename}`);
        return res.send(template.data);
    }

    @Get('export')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(UserRole.ADMIN)
    @ApiOperation({ summary: 'Export users to CSV or XLSX' })
    @ApiResponse({ status: 200, description: 'Users exported.' })
    async exportUsers(@Query() query: ExportUsersQueryDto, @Res() res: Response) {
        const { format, site = 'ALL', fields, ...filters } = query;
        return this.sendUserExport(res, format, site, fields, { ...filters, siteCode: site });
    }

    @Post('export')
    @HttpCode(200)
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(UserRole.ADMIN)
    @ApiOperation({ summary: 'Export the given users to CSV or XLSX' })
    @ApiResponse({ status: 200, description: 'Users exported.' })
    async exportSelectedUsers(@Body() dto: ExportSelectedUsersDto, @Res() res: Response) {
        return this.sendUserExport(res, dto.format, 'ALL', dto.fields, { userIds: dto.userIds });
    }

    /** With `@Res()` Nest leaves the response to us, so the CSV has to be sent here too. */
    private async sendUserExport(res: Response, format: UserExportFormat | undefined, site: string, fields: string | undefined, filters: UserListFilterOptions) {
        const fieldList = (fields ?? '').split(',').map((field) => field.trim()).filter(Boolean);
        if (format !== 'xlsx') {
            return res.json(await this.usersService.exportUsers(fieldList, filters));
        }
        const buffer = await this.usersService.exportUsersXlsx(site, fieldList, filters);
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename=users_${encodeURIComponent(site)}_${new Date().toISOString().split('T')[0]}.xlsx`);
        return res.send(buffer);
    }

    @Patch(':id')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(UserRole.ADMIN)
    @ApiOperation({ summary: 'Update user details (Admin)' })
    @ApiResponse({ status: 200, description: 'User updated successfully.' })
    async updateUser(
        @Param('id') userId: string,
        @Body() updateUserDto: UpdateUserDto,
        @Req() req: any,
    ) {
        return this.usersService.updateUserByAdmin(userId, updateUserDto, req.user?.userId);
    }

    @Patch(':id/role')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(UserRole.ADMIN)
    @ApiOperation({ summary: 'Update user role' })
    @ApiResponse({ status: 200, description: 'User role updated.' })
    async updateRole(
        @Param('id') userId: string,
        @Body() dto: UpdateUserRoleDto,
        @Req() req: any,
    ) {
        return this.usersService.updateRole(userId, dto.role, req.user?.userId, dto.presetId);
    }

    @Patch(':id/status')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(UserRole.ADMIN)
    @ApiOperation({ summary: 'Toggle user active status' })
    @ApiResponse({ status: 200, description: 'User status updated.' })
    async toggleUserStatus(
        @Param('id') userId: string,
        @Body('isActive') isActive: boolean,
        @Req() req: any,
    ) {
        return this.usersService.toggleUserStatus(userId, isActive, req.user?.userId);
    }

    @Post(':id/reset-password')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(UserRole.ADMIN, UserRole.AGENT)
    @ApiOperation({ summary: 'Reset user password (Admin/Agent)' })
    @ApiResponse({ status: 200, description: 'Password reset successfully.' })
    async resetUserPassword(
        @Param('id') userId: string,
        @Body() body: ResetPasswordDto,
        @Req() req: any,
    ) {
        return this.usersService.resetPassword(userId, body.newPassword, req.user.userId, req.user.role);
    }

    @Delete(':id')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(UserRole.ADMIN)
    @ApiOperation({ summary: 'Delete a user (Admin only)' })
    @ApiResponse({ status: 200, description: 'User deleted successfully.' })
    async deleteUser(@Param('id') userId: string, @Req() req: any) {
        return this.usersService.deleteUser(userId, req.user.userId);
    }

    @Post('bulk-delete')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(UserRole.ADMIN)
    @ApiOperation({ summary: 'Delete multiple users' })
    @ApiResponse({ status: 200, description: 'Users deleted successfully.' })
    async bulkDeleteUsers(@Body('userIds') userIds: string[], @Req() req: any) {
        return this.usersService.bulkDeleteUsers(userIds, req.user.userId);
    }

    @Post('bulk-status')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(UserRole.ADMIN)
    @ApiOperation({ summary: 'Update status for multiple users' })
    @ApiResponse({ status: 200, description: 'User statuses updated.' })
    async bulkUpdateStatus(
        @Body('userIds') userIds: string[],
        @Body('isActive') isActive: boolean,
        @Req() req: any,
    ) {
        return this.usersService.bulkUpdateStatus(userIds, isActive, req.user?.userId);
    }

    /**
     * POST /users/:id/unlock-lockout
     * Clear the PageAccessGuard access-denial lockout for a specific user.
     * Admins use this to immediately restore access for users locked out due to
     * repeated 403 denials (e.g. from a prior misconfiguration).
     */
    @Post(':id/unlock-lockout')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(UserRole.ADMIN)
    @ApiOperation({ summary: 'Clear page-access lockout for a user (Admin only)' })
    @ApiResponse({ status: 200, description: 'Lockout cleared.' })
    async unlockUserLockout(@Param('id') userId: string) {
        const lockoutKey = `accessLockout:${userId}`;
        const denialKey = `accessDenials:${userId}`;
        await Promise.all([
            this.cacheService.delAsync(lockoutKey),
            this.cacheService.delAsync(denialKey),
        ]);
        return { success: true, message: `Lockout cleared for user ${userId}` };
    }
}

