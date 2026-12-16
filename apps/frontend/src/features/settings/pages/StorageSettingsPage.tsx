import { useState } from 'react';
import FileRetentionSettings from './FileRetentionSettings';
import SynologyBackupSettings from './SynologyBackupSettings';
import { SetHead } from '../components/SettingsParts';
import { SetSeg } from '../components/SettingsLayout';

type View = 'retention' | 'synology';
const VIEWS: { value: View; label: string }[] = [
    { value: 'retention', label: 'File dan retensi' },
    { value: 'synology', label: 'Backup Synology' },
];

export const StorageSettingsPage = () => {
    const [view, setView] = useState<View>('retention');
    return (
        <div>
            <SetHead title="Penyimpanan" sub="Pemakaian ruang, aturan hapus otomatis dan backup ke Synology NAS."
                actions={<SetSeg label="Bagian penyimpanan" value={view} onChange={setView} options={VIEWS} />} />
            {view === 'retention' ? <FileRetentionSettings /> : <SynologyBackupSettings />}
        </div>
    );
};

export default StorageSettingsPage;
