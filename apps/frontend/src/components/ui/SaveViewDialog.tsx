import React, { useId, useState } from 'react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';

interface SaveViewDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** Returns true when the view was saved; the dialog then closes and resets. */
    onSave: (name: string, makeDefault: boolean) => boolean;
    /** Lets the opener choose where focus lands on close (e.g. back on the menu trigger). */
    onCloseAutoFocus?: (event: Event) => void;
}

/** "Save Current View" dialog. Rendered outside any menu so closing the menu cannot unmount it. */
export const SaveViewDialog: React.FC<SaveViewDialogProps> = ({ open, onOpenChange, onSave, onCloseAutoFocus }) => {
    const nameId = useId();
    const [name, setName] = useState('');
    const [makeDefault, setMakeDefault] = useState(false);

    const handleSave = () => {
        if (!name.trim()) return;
        if (onSave(name.trim(), makeDefault)) {
            setName('');
            setMakeDefault(false);
            onOpenChange(false);
        }
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent size="sm" className="gap-0 shadow-xl" aria-describedby={undefined} onCloseAutoFocus={onCloseAutoFocus}>
                <DialogTitle className="text-lg font-semibold text-card-foreground mb-4">
                    Save Current View
                </DialogTitle>

                <div className="space-y-4">
                    <div>
                        <label htmlFor={nameId} className="block text-sm font-medium text-card-foreground mb-1">
                            Filter Name
                        </label>
                        <input
                            id={nameId}
                            type="text"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            placeholder="e.g., My Open Tickets"
                            className="w-full px-3 py-2 rounded-lg border border-border bg-card text-card-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50"
                            autoFocus
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') handleSave();
                            }}
                        />
                    </div>

                    <label className="flex items-center gap-2 cursor-pointer">
                        <input
                            type="checkbox"
                            checked={makeDefault}
                            onChange={(e) => setMakeDefault(e.target.checked)}
                            className="w-4 h-4 rounded border-border text-primary focus:ring-primary"
                        />
                        <span className="text-sm text-muted-foreground">
                            Set as default view
                        </span>
                    </label>
                </div>

                <div className="flex justify-end gap-2 mt-6">
                    <button
                        onClick={() => onOpenChange(false)}
                        className="px-4 py-2 text-sm font-medium text-muted-foreground hover:bg-fill rounded-lg transition-colors"
                    >
                        Cancel
                    </button>
                    <button
                        onClick={handleSave}
                        disabled={!name.trim()}
                        className="px-4 py-2 text-sm font-medium bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                        Save Filter
                    </button>
                </div>
            </DialogContent>
        </Dialog>
    );
};
