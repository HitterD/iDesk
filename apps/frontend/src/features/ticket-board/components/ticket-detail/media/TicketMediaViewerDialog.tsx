import React from 'react';
import { MediaViewer } from './MediaViewer';
import type { TicketMediaViewerState } from './useTicketMediaViewer';

interface TicketMediaViewerDialogProps {
    viewer: TicketMediaViewerState;
    /** The chat that owns the messages: the viewer jumps to and replies through it. */
    chatRef: React.RefObject<{ jumpToMessage: (id: string) => void; replyToMessage: (id: string) => void } | null>;
    /** False on closed tickets, where the composer is gone. */
    canReply: boolean;
}

/** The ticket's media viewer, wired to the chat's jump and reply actions; renders nothing while closed. */
export const TicketMediaViewerDialog: React.FC<TicketMediaViewerDialogProps> = ({ viewer, chatRef, canReply }) => {
    if (!viewer.isOpen) return null;
    return (
        <MediaViewer
            items={viewer.items}
            index={viewer.index}
            onIndexChange={viewer.goTo}
            onClose={viewer.close}
            // Read at click time: the chat mounts and unmounts with its tab.
            onJumpToMessage={(id) => chatRef.current?.jumpToMessage(id)}
            onReplyToMessage={canReply ? (id) => chatRef.current?.replyToMessage(id) : undefined}
        />
    );
};
