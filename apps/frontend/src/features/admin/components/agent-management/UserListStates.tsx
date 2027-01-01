import { CloudOff, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ResEmpty, ResSkeletonRows } from '@/components/resources/ResourceParts';

const SKELETON_ROWS = 8;

/** First load only: later searches keep the old rows on screen. */
export const UserListSkeleton = () => (
    <div role="status" aria-label="Memuat daftar user" className="res-table"><ResSkeletonRows rows={SKELETON_ROWS} /></div>
);

export const UserListError = ({ message, onRetry }: { message: string; onRetry: () => void }) => (
    <div role="alert" className="res-table">
        <ResEmpty icon={CloudOff} title="Daftar user gagal dimuat" cta={<Button variant="primary" onClick={onRetry}><RefreshCw aria-hidden="true" />Coba lagi</Button>}>
            {message} Pencarian, filter, dan user yang sudah kamu pilih tetap tersimpan.
        </ResEmpty>
    </div>
);
