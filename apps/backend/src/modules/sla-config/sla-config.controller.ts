import { Controller, Delete, Get, Patch, Body, Param, Post, Req, UseGuards } from '@nestjs/common';
import { SlaConfigService } from './sla-config.service';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/infrastructure/guards/jwt-auth.guard';
import { RolesGuard } from '../../shared/core/guards/roles.guard';
import { Roles } from '../../shared/core/decorators/roles.decorator';
import { UserRole } from '../users/enums/user-role.enum';
import { CreateSlaConfigDto } from './dto/create-sla-config.dto';
import { UpdateSlaConfigDto } from './dto/update-sla-config.dto';

/** Every staff role: the ticket page shows the SLA target next to each priority. */
export const SLA_CONFIG_READER_ROLES: readonly UserRole[] = Object.values(UserRole).filter((role) => role !== UserRole.USER);

/** The only `/sla-config` controller. Staff read the targets; the class-level role keeps every write ADMIN-only. */
@ApiTags('SLA Config')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('sla-config')
export class SlaConfigController {
    constructor(private readonly slaConfigService: SlaConfigService) { }

    @Get()
    @ApiOperation({ summary: 'Get all SLA configurations' })
    @Roles(...SLA_CONFIG_READER_ROLES)
    findAll() {
        return this.slaConfigService.findAll();
    }

    @Patch(':id')
    @ApiOperation({ summary: 'Update SLA configuration' })
    update(@Param('id') id: string, @Body() body: UpdateSlaConfigDto, @Req() req: any) {
        return this.slaConfigService.update(id, body, req.user?.id || req.user?.userId);
    }

    @Post()
    @ApiOperation({ summary: 'Create an SLA configuration for a new priority' })
    create(@Body() body: CreateSlaConfigDto, @Req() req: any) {
        return this.slaConfigService.create(body, req.user?.id || req.user?.userId);
    }

    @Delete(':id')
    @ApiOperation({ summary: 'Delete SLA configuration' })
    remove(@Param('id') id: string, @Req() req: any) {
        return this.slaConfigService.remove(id, req.user?.id || req.user?.userId);
    }

    @Post('reset')
    @ApiOperation({ summary: 'Reset SLA configuration to defaults' })
    reset(@Req() req: any) {
        return this.slaConfigService.resetDefaults(req.user?.id || req.user?.userId);
    }
}
