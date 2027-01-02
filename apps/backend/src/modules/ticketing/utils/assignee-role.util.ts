import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { UserRole } from '../../users/enums/user-role.enum';
import { HandlingTeam } from '../entities/ticket.entity';

const DEV_ROLES: readonly UserRole[] = [UserRole.AGENT_ORACLE, UserRole.AGENT_WEB_DEV, UserRole.AGENT_MOBILE_DEV];
const DEV_TEAMS: readonly HandlingTeam[] = [HandlingTeam.ORACLE_DEV, HandlingTeam.WEB_DEV, HandlingTeam.MOBILE_DEV];
const ASSIGNABLE_ROLES: readonly UserRole[] = [
    UserRole.AGENT_OPERATIONAL_SUPPORT, UserRole.AGENT_ADMIN, UserRole.AGENT, UserRole.ADMIN, ...DEV_ROLES,
];

export function assertAssignableRole(role: UserRole): void {
    if (!ASSIGNABLE_ROLES.includes(role)) {
        throw new BadRequestException('Assignee must be an operational support agent, developer agent, or admin');
    }
}

/** Developer tickets go to developers (or an admin), support tickets never do. */
export function assertRoleFitsTeam(role: UserRole, handlingTeam: HandlingTeam | null | undefined): void {
    const isDevTicket = DEV_TEAMS.includes(handlingTeam ?? HandlingTeam.OPS_SUPPORT);
    if (isDevTicket && !DEV_ROLES.includes(role) && role !== UserRole.ADMIN) {
        throw new ForbiddenException('Only Developer agents or ADMIN can be assigned to developer tickets');
    }
    if (!isDevTicket && DEV_ROLES.includes(role)) {
        throw new ForbiddenException('General support tickets cannot be assigned to Developer agents');
    }
}
