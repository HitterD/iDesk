import type { AttachmentInfo } from './attachmentKind';
import type { TicketSystemEvent } from './ActivityEvent';

export interface TicketParticipant {
    id: string;
    ticketId: string;
    userId: string;
    role: string;
    joinedAt: string;
    user?: {
        id: string;
        fullName: string;
        email: string;
        avatarUrl?: string | null;
        department?: {
            name: string;
        };
    };
    invitedBy?: {
        id: string;
        fullName: string;
    } | null;
}

export interface TicketDetail {
    id: string;
    ticketNumber?: string;
    title: string;
    description: string;
    status: string;
    priority: string;
    category: string;
    ticketType?: string;
    requestKind?: 'HARDWARE' | 'EFORM' | null;
    isNonSla?: boolean;
    flowPhase?: string | null;
    flowPhaseLabel?: string | null;
    administrativeClosureReason?: string | null;
    flowPhaseSince?: string | null;
    installScheduledAt?: string | null;
    installScheduleMissed?: boolean;
    flowScheduleAwaitingUser?: boolean;
    handlingTeam?: 'OPS_SUPPORT' | 'ORACLE_DEV' | 'MOBILE_DEV' | 'WEB_DEV' | string;
    siteId?: string | null;
    site?: { id?: string; code: string; name: string } | null;
    forwardedFromTeam?: string | null;
    forwardedFromSiteId?: string | null;
    forwardedFromSite?: { id?: string; code: string; name: string } | null;
    device?: string;
    /** WEB, EMAIL or IPOP (filed through the iPop integration). */
    source?: string;
    /** Connected app that filed it (source API), e.g. 'EBBK'. */
    externalSource?: string | null;
    criticalReason?: string;
    createdAt: string;
    updatedAt: string;
    /** Staff member who filed the ticket on the requester's behalf; absent when the requester filed it. */
    createdBy?: { id: string; fullName: string } | null;
    slaTarget?: string;
    /** 'requester' = I filed it but don't handle it: view/chat only. */
    viewerAccess?: 'handler' | 'requester';
    /** Each side's chat read marker (requester side / handling team); drives the read ticks. */
    userLastReadAt?: string | null;
    agentLastReadAt?: string | null;
    slaStartedAt?: string;
    /** Business minutes left while the SLA clock is held (waiting vendor, resolved). */
    slaRemainingMinutes?: number | null;
    lastPausedAt?: string | null;
    /** Agreed vendor visit while WAITING_VENDOR. */
    vendorVisitAt?: string | null;
    /** Why a WAITING_VENDOR ticket waits (template or typed by the PIC). */
    vendorNote?: string | null;
    /** Set when cancelled through the cancel action (reason code + optional note). */
    cancelReasonCode?: string | null;
    cancelReason?: string | null;
    firstResponseRemainingMinutes?: number | null;
    firstResponseAt?: string;
    firstResponseTarget?: string;
    isFirstResponseBreached?: boolean;
    targetResolutionDate?: string;
    // Hardware Installation fields
    isHardwareInstallation?: boolean;
    scheduledDate?: string;
    scheduledTime?: string;
    hardwareType?: string;
    userAcknowledged?: boolean;
    /** Requester confirmation window while status is RESOLVED; auto-closes after this. */
    resolutionDeadlineAt?: string | null;
    closedAt?: string | null;
    disputedAt?: string | null;
    user: {
        /** Present in the findOne payload via the `user` relation; drives the presence dot. */
        id?: string;
        fullName: string;
        email: string;
        avatarUrl?: string | null;
        department?: {
            name: string;
        };
        site?: {
            name: string;
            code?: string;
        };
    };
    assignedTo?: {
        id: string;
        fullName: string;
        email?: string;
        site?: { name?: string; code?: string };
    };
    requester?: {
        fullName?: string;
    } | null;
    customerSession?: {
        fullName?: string;
    } | null;
    messages?: {
        id: string;
        content: string;
        createdAt: string;
        isSystemMessage: boolean;
        /** Structured activity (who changed what); absent on older system messages. */
        systemEvent?: TicketSystemEvent | null;
        isInternal?: boolean;
        /** 'WEB' | 'EMAIL'; e-mailed messages cannot be edited or deleted. */
        source?: string;
        editedAt?: string | null;
        /** Deleted for everyone: the server sends no text or files for it. */
        isDeleted?: boolean;
        /** Deleted by someone other than the sender (an admin). */
        deletedByAdmin?: boolean;
        replyToId?: string | null;
        /** The message this one answers; `snippet` is empty when that message was deleted. */
        replyTo?: { id: string; senderName: string; snippet: string; isDeleted: boolean } | null;
        isPinned?: boolean;
        pinnedAt?: string | null;
        canUnpin?: boolean;
        /** Saved reactions: who reacted with which emoji (one per person). */
        reactions?: { emoji: string; count: number; userIds: string[]; userNames: string[] }[];
        mentionedUserIds?: string[];
        /** The people this message mentions, for the chips. */
        mentions?: { id: string; fullName: string }[];
        attachments: string[];
        attachmentInfo?: AttachmentInfo[] | null;
        sender?: {
            id?: string;
            fullName: string;
            role?: string;
            avatarUrl?: string | null;
        };
    }[];
    participants?: TicketParticipant[];
    isParticipant?: boolean;
    slaAdjustments?: SlaAdjustment[];
}

export type SlaAdjustmentReasonCategory =
    | 'WAITING_USER'
    | 'WAITING_VENDOR'
    | 'WAITING_APPROVAL'
    | 'TECHNICAL_COMPLEXITY'
    | 'EXTERNAL_DEPENDENCY'
    | 'OTHER';

export interface SlaAdjustment {
    id: string;
    ticketId: string;
    type: 'EXTEND';
    minutes: number;
    reasonCategory: SlaAdjustmentReasonCategory;
    reasonText: string;
    previousTarget: string | null;
    newTarget: string | null;
    actorId: string | null;
    actor?: {
        id: string;
        fullName: string;
        email?: string;
        avatarUrl?: string | null;
    };
    approvedById?: string | null;
    createdAt: string;
}

export interface Agent {
    id: string;
    fullName: string;
    email: string;
    role: string;
    avatarUrl?: string;
    site?: {
        name?: string;
        code?: string;
    };
}

