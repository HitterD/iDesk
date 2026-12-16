export interface RetentionSettings {
    enabled: boolean;
    retentionDays: number;
    onlyResolvedTickets: boolean;
}

export interface ImageCompressionSettings extends RetentionSettings {
    quality: number;
    maxWidth: number;
}

export interface StorageSettings {
    autoCleanupEnabled: boolean;
    attachments: RetentionSettings;
    notes: RetentionSettings;
    discussions: RetentionSettings;
    imageCompression?: ImageCompressionSettings;
}

export interface StorageStats {
    total: { count: number; sizeBytes: number };
    attachments: { count: number; sizeBytes: number };
    byFolder: Record<string, { count: number; sizeBytes: number }>;
}

export interface CleanupPreview {
    attachments: { count: number; sizeBytes: number; files: string[] };
    notes: { count: number };
    discussions: { count: number };
}

export interface ImageCompressionPreview {
    eligibleCount: number;
    totalSizeBytes: number;
    estimatedSavingsBytes: number;
}

export interface ImageCompressionResult {
    compressedCount: number;
    freedBytes: number;
    savingsPercentage: number;
}

export interface CleanupRange {
    fromDate: string;
    toDate: string;
    deleteAttachments: boolean;
    deleteNotes: boolean;
    deleteDiscussions: boolean;
    onlyResolvedTickets: boolean;
}

export const DEFAULT_COMPRESSION: ImageCompressionSettings = { enabled: true, retentionDays: 90, onlyResolvedTickets: true, quality: 80, maxWidth: 1600 };

export const compressionOf = (s: StorageSettings): ImageCompressionSettings => ({ ...DEFAULT_COMPRESSION, ...(s.imageCompression ?? {}) });

export const formatBytes = (bytes: number): string => {
    if (!bytes) return '0 B';
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), sizes.length - 1);
    return `${parseFloat((bytes / 1024 ** i).toFixed(i ? 1 : 0)).toLocaleString('id-ID')} ${sizes[i]}`;
};

/** "90 hari" → "± 3 bulan", for the hint next to a day count. */
export const durationLabel = (days: number): string => {
    if (days <= 0) return 'Tidak pernah dihapus';
    if (days < 30) return `${days} hari`;
    if (days < 365) return `± ${Math.floor(days / 30)} bulan`;
    return `± ${Math.floor(days / 365)} tahun`;
};

export const FOLDER_LABEL: Record<string, string> = {
    attachments: 'Lampiran', avatars: 'Foto profil', signatures: 'Tanda tangan', sounds: 'Suara', chat: 'Chat', kb: 'Basis pengetahuan',
};
