import React, { useState } from 'react';
import { cn } from '@/lib/utils';
import { stickerMotion } from '@/components/ui/emoji/emojiText';

interface StickerBodyProps {
    emoji: string;
    /** Arrived while the chat was open: moves once as it lands. */
    isArriving: boolean;
    title?: string;
}

/**
 * One emoji sent on its own, drawn big. It moves for a moment when it lands, on hover and when
 * tapped, then rests (reduced motion turns the movement off in CSS).
 */
export const StickerBody: React.FC<StickerBodyProps> = ({ emoji, isArriving, title }) => {
    const [playing, setPlaying] = useState(isArriving);
    const sticker = emoji.trim();
    return (
        <div
            className={cn('chat-sticker', playing && 'is-playing')}
            data-motion={stickerMotion(sticker)}
            role="img"
            aria-label={`Sticker ${sticker}`}
            title={title}
            onClick={() => setPlaying(true)}
            onAnimationEnd={() => setPlaying(false)}
        >
            {sticker}
        </div>
    );
};
