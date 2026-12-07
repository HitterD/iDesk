import React from 'react';
import { FileCheck, History, Package, MessageCircle, SlidersHorizontal } from 'lucide-react';
import { SegmentedControl, type SegmentedOption } from '@/components/ui/segmented-control';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { PinnedMessagesBar, type PinnedBarItem } from './PinnedMessagesBar';
import { quotableText } from './messageThread';

export type DetailTab = 'chat' | 'details' | 'document' | 'activity';

/** Below lg the inspector has no column of its own, so it becomes a third segment. */
const DESKTOP_QUERY = '(min-width: 1024px)';

const chatOption = (messageCount: number | undefined): SegmentedOption<DetailTab> => ({
    value: 'chat',
    icon: MessageCircle,
    title: messageCount === undefined ? 'Percakapan' : `${messageCount} pesan`,
    // The count is visual only, so the segment keeps "Percakapan" as its accessible name.
    label: messageCount === undefined ? 'Percakapan' : (
        <>Percakapan<span className="td-tab-count" aria-hidden="true" data-testid="chat-tab-count">{messageCount}</span></>
    ),
});
const DETAILS: SegmentedOption<DetailTab> = { value: 'details', label: 'Properti', title: 'Properti', icon: SlidersHorizontal };
const ACTIVITY: SegmentedOption<DetailTab> = { value: 'activity', label: 'Aktivitas', title: 'Aktivitas', icon: History };

/** Non-system messages, as counted on the "Percakapan" tab (same rule as before the redesign). */
export const countChatMessages = (messages: ReadonlyArray<{ isSystemMessage?: boolean }> | undefined): number =>
    messages?.filter(m => !m.isSystemMessage).length ?? 0;

interface PinnableMessage {
    id: string;
    content: string;
    isPinned?: boolean;
    pinnedAt?: string | null;
    canUnpin?: boolean;
    isDeleted?: boolean;
    sender?: { fullName?: string } | null;
}

/** The pinned, live messages of a ticket as the bar shows them, oldest first (internal ones only reach staff). */
export const pinsOf = (messages: ReadonlyArray<PinnableMessage> | undefined): PinnedBarItem[] =>
    (messages ?? [])
        .filter((m) => m.isPinned && !m.isDeleted)
        .sort((a, b) => new Date(a.pinnedAt ?? 0).getTime() - new Date(b.pinnedAt ?? 0).getTime())
        .map((m) => ({
            id: m.id,
            senderName: m.sender?.fullName ?? '',
            snippet: quotableText(m.content),
            ...(typeof m.canUnpin === 'boolean' ? { canUnpin: m.canUnpin } : {}),
        }));

interface DetailTabsProps {
    value: DetailTab;
    onChange: (tab: DetailTab) => void;
    /** Badge on the "Percakapan" segment; omitted → no badge. */
    messageCount?: number;
    requestDocumentVersion?: number | null;
    /** Pinned messages, shown in the empty space beside the tabs while the conversation is open. */
    pins?: PinnedBarItem[];
    onJumpToPin?: (messageId: string) => void;
    onUnpinPin?: (messageId: string) => void;
}

/** Mockup `.convo-head .seg`: Percakapan / Aktivitas (+ Properti on narrow screens). */
export const DetailTabs: React.FC<DetailTabsProps> = ({ value, onChange, messageCount, pins = [], onJumpToPin, onUnpinPin, requestDocumentVersion }) => {
    const isDesktop = useMediaQuery(DESKTOP_QUERY);
    const chat = chatOption(messageCount);
    const isRequest = requestDocumentVersion !== undefined;
    const documentTab: SegmentedOption<DetailTab> = {
        value: 'document', icon: FileCheck,
        label: <>Dokumen{requestDocumentVersion != null && <span aria-hidden="true" className="td-tab-count">v{requestDocumentVersion}</span>}</>,
    };
    const options = isRequest
        ? [chat, { ...DETAILS, label: 'Rincian', icon: Package }, documentTab, ACTIVITY]
        : isDesktop ? [chat, ACTIVITY] : [chat, DETAILS, ACTIVITY];
    // Leaving desktop "details" (panel toggle on a narrow window) falls back to the conversation.
    const shown = !isRequest && isDesktop && value === 'details' ? 'chat' : value;
    const tabs = (
        <SegmentedControl
            options={options}
            value={shown}
            onValueChange={onChange}
            aria-label="Tampilan tiket"
            className="td-tabs"
        />
    );
    if (pins.length === 0 || !onJumpToPin || shown !== 'chat') return tabs;
    return (
        <div className="td-tabs-row">
            {tabs}
            <PinnedMessagesBar pins={pins} onJump={onJumpToPin} onUnpin={onUnpinPin} variant="inline" />
        </div>
    );
};
