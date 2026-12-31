import type { ReactElement, ReactNode } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { useMediaQuery } from '@/hooks/useMediaQuery';

interface AccessPopoverProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    trigger: ReactElement;
    title: string;
    /** Whose access this is; always visible, so a wrong row is noticed before saving. */
    person: string;
    children: ReactNode;
}

/** Panel under the clicked cell; a sheet from the bottom where rows are cards (same breakpoint as `.res-row`). */
export function AccessPopover({ open, onOpenChange, trigger, title, person, children }: AccessPopoverProps) {
    const isCardLayout = useMediaQuery('(max-width: 860px)');

    if (isCardLayout) {
        return (
            <Sheet open={open} onOpenChange={onOpenChange}>
                <SheetTrigger asChild>{trigger}</SheetTrigger>
                <SheetContent side="bottom" className="mg-access is-sheet picker-panel">
                    <div className="mg-access-head">
                        <SheetTitle className="mg-access-title">{title}</SheetTitle>
                        <SheetDescription className="mg-access-person">{person}</SheetDescription>
                    </div>
                    {children}
                </SheetContent>
            </Sheet>
        );
    }
    return (
        <Popover open={open} onOpenChange={onOpenChange}>
            <PopoverTrigger asChild>{trigger}</PopoverTrigger>
            <PopoverContent align="start" sideOffset={6} collisionPadding={12} className="mg-access picker-panel p-0" aria-label={`${title}: ${person}`}>
                <div className="mg-access-head">
                    <b className="mg-access-title">{title}</b>
                    <span className="mg-access-person">{person}</span>
                </div>
                {children}
            </PopoverContent>
        </Popover>
    );
}
