import { Controller, Get, HttpCode, Post, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/infrastructure/guards/jwt-auth.guard';
import { RolesGuard } from '../../shared/core/guards/roles.guard';
import { Roles } from '../../shared/core/decorators/roles.decorator';
import { UserRole } from '../users/enums/user-role.enum';
import { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/entities/audit-log.entity';
import { EmailOutboxService } from './email-outbox.service';

/** Settings > Email: emails that have not gone out yet, and sending them all again. Admins only. */
@Controller('settings/mail/outbox')
@UseGuards(JwtAuthGuard, RolesGuard)
export class EmailOutboxController {
    constructor(
        private readonly outbox: EmailOutboxService,
        private readonly audit: AuditService,
    ) { }

    @Get()
    @Roles(UserRole.ADMIN)
    summary() {
        return this.outbox.summary();
    }

    @Post('resend')
    @HttpCode(200)
    @Roles(UserRole.ADMIN)
    async resend(@Request() req: any) {
        const result = await this.outbox.resendAll();
        this.audit.logAsync({
            userId: req.user?.userId || 'system',
            action: AuditAction.SETTINGS_CHANGE,
            entityType: 'settings',
            entityId: 'mail.outbox',
            newValue: result,
            description: `Resent failed emails (${result.notifications} notifications, ${result.otherMail} other)`,
        });
        return result;
    }
}
