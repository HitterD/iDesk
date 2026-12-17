import { formatDistanceToNow } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import { Button } from '@/components/ui/button';
import { SetFacts, SetGroup } from '../components/SettingsLayout';
import { useEmailOutbox, type EmailOutbox } from './useEmailOutbox';

const count = (n: number, label: string) => <><b>{n}</b> {label}</>;

function facts(o: EmailOutbox): React.ReactNode[] {
    const items = [count(o.waiting, 'menunggu dicoba lagi'), count(o.failed, 'gagal')];
    if (o.otherMail) items.push(<>Email lain: {count(o.otherMail.waiting, 'menunggu')}, {count(o.otherMail.failed, 'gagal')}</>);
    return items;
}

/**
 * Notification emails that could not go out yet. They are retried on their own for about
 * 16 hours; "Kirim ulang semua" is for after the mail server is fixed, so they go now.
 */
export const EmailOutboxGroup = () => {
    const { data, isLoading, isError, resend } = useEmailOutbox();
    const pending = data ? data.waiting + data.failed + (data.otherMail ? data.otherMail.waiting + data.otherMail.failed : 0) : 0;
    const resendable = data ? data.waiting + data.failed + (data.otherMail?.failed ?? 0) : 0;

    return (
        <SetGroup title="Antrian email"
            sub="Email yang gagal dicoba lagi otomatis selama sekitar 16 jam. Email yang ditahan karena jam tenang penerima ikut menunggu di sini."
            actions={<Button type="button" variant="soft" size="sm" disabled={!resendable} loading={resend.isPending} onClick={() => resend.mutate()}>Kirim ulang semua</Button>}>
            {isLoading && <p className="set-note">Memuat antrian…</p>}
            {isError && <p className="set-note">Antrian email belum bisa dibaca.</p>}
            {data && pending === 0 && <p className="set-note">Semua email sudah terkirim. Tidak ada yang menunggu atau gagal dalam 7 hari terakhir.</p>}
            {data && pending > 0 && <SetFacts items={facts(data)} />}
            {data && pending > 0 && data.lastError && (
                <p className="set-warn" style={{ marginTop: 8 }}>
                    Error terakhir{data.lastErrorAt && <>, {formatDistanceToNow(new Date(data.lastErrorAt), { addSuffix: true, locale: idLocale })}</>}:{' '}
                    <span className="set-mono">{data.lastError}</span>
                </p>
            )}
        </SetGroup>
    );
};
