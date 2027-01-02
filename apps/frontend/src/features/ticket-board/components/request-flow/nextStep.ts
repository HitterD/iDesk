import { flowApprovalLabels } from './approvalLabels';
import { givesNoCredentials } from './dialogs/accessData';
import { canSubmitDraft, closureLabel, isAdministrativeClosure, latestSignedForm, needsNoSignedForm, RESCHEDULE_LIMIT, type RequestFlowView } from './flowTypes';

/** One button of the "next step" bar. `cls` is the button style; the dialogs and endpoints behind `act` live in the page. */
export interface StepAction { act: string; label: string; icon?: string; cls?: string; danger?: boolean }

export interface NextStep {
    /** It is the viewer's turn: the bar is highlighted and says "Giliran Anda". */
    mine: boolean;
    tone: 'hw' | 'ef' | 'navy';
    icon: string;
    title: string;
    sub: string;
    missedSchedule?: boolean;
    primary?: StepAction;
    second?: StepAction;
    /** The "Lainnya" menu: rare actions stay out of sight. */
    more: StepAction[];
}

const NO_ACTIONS: StepAction[] = [];
const ISSUE_LABEL = 'Akses belum berfungsi';
const AUTO_CLOSE_NOTE = 'Tiket tertutup otomatis setelah 1 hari kerja tanpa respons.';

const dateLabel = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'long', year: 'numeric' });
const dayLabel = (iso: string): string => dateLabel.format(new Date(iso));

const slotLabel = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/**
 * What the viewer should do next, from the request's phase and how the viewer relates to it. One primary button at
 * most, so nobody has to guess which one to press; the table follows the approved mockup (`nextOf`).
 */
export function nextStep(view: RequestFlowView, viewerId?: string): NextStep {
    const base = baseStep(view, viewerId);
    if (!canCancel(view)) return base;
    return { ...base, more: [...base.more, { act: 'cancelReq', label: 'Batalkan permintaan', icon: 'xC', danger: true }] };
}

/** Fallback matrix when `view.canCancel` from the backend is omitted (tests): matches `cancel-policy.ts`. */
const REQUESTER_HARDWARE_CANCEL_PHASES: readonly string[] = ['review'];
const REQUESTER_EFORM_CANCEL_PHASES: readonly string[] = ['draft', 'review', 'appr_mgr', 'appr_gm'];
const IT_HARDWARE_CANCEL_PHASES: readonly string[] = ['review', 'appr_mgr', 'appr_gm', 'procure', 'delivery', 'schedule', 'install'];
const IT_EFORM_CANCEL_PHASES: readonly string[] = ['draft', 'review', 'upload', 'appr_mgr', 'appr_gm', 'fulfill', 'confirm'];
function canCancel(view: RequestFlowView): boolean {
    if (typeof view.canCancel === 'boolean') return view.canCancel;
    const isHardware = view.kind === 'HARDWARE';
    if (view.viewerRoleInFlow === 'REQUESTER') {
        return (isHardware ? REQUESTER_HARDWARE_CANCEL_PHASES : REQUESTER_EFORM_CANCEL_PHASES).includes(view.phase);
    }
    if (view.viewerRoleInFlow === 'ICT') {
        return (isHardware ? IT_HARDWARE_CANCEL_PHASES : IT_EFORM_CANCEL_PHASES).includes(view.phase);
    }
    return false;
}

const wibDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' });
/** An access given before the request was withdrawn is not taken away by it; it runs until its own end. */
function keptAccessText(end: string | null | undefined): string {
    if (!end) return 'akses tetap aktif';
    return end.slice(0, 10) < wibDay.format(new Date()) ? `akses sudah berakhir ${dayLabel(end)}` : `akses tetap aktif sampai ${dayLabel(end)}`;
}

/** The requester and ICT may open the stored credentials; the server decides per role and audits every read. */
const showCredentials = (view: RequestFlowView): StepAction[] =>
    view.eform?.hasCredentials ? [{ act: 'showCred', label: 'Lihat kredensial', icon: 'key' }] : NO_ACTIONS;

function baseStep(view: RequestFlowView, viewerId?: string): NextStep {
    const tone = view.kind === 'HARDWARE' ? 'hw' : 'ef';
    const primaryClass = view.kind === 'HARDWARE' ? 'hwb' : 'efb';
    const P = (act: string, label: string, icon: string, cls: string = primaryClass): StepAction => ({ act, label, icon, cls });
    const step = (o: Partial<NextStep> & Pick<NextStep, 'icon' | 'title' | 'sub'>): NextStep => ({ mine: false, tone, more: NO_ACTIONS, ...o });
    const { phase, viewerRoleInFlow: role } = view;
    const schedule = view.hardware?.schedule ?? null;
    const slotsOffered = canPickSlot(schedule);

    if (view.resolved) return whileResolved(view, step, P);
    if (phase === 'done' && view.kind === 'EFORM' && role === 'REQUESTER') {
        const end = view.eform?.endDate;
        return step({
            tone: 'navy', icon: 'key', title: end ? `Akses aktif sampai ${dayLabel(end)}` : 'Akses aktif (permanen)',
            sub: 'Kami ingatkan H-7, H-3 dan di hari terakhir.',
            primary: end ? P('renew', 'Perpanjang akses', 'refresh') : undefined,
            second: view.eform?.hasCredentials ? P('showCred', 'Lihat kredensial', 'key', '') : undefined,
            more: [{ act: 'tabDoc', label: 'Dokumen final', icon: 'fileCheck' }],
        });
    }
    if (phase === 'done') {
        return step({ tone: 'navy', icon: 'checkC', title: 'Tiket selesai', sub: needsNoSignedForm(view) ? 'Dokumen final tersimpan di tiket.' : 'Semua tanda tangan tersimpan di dokumen final.', second: P('tabDoc', 'Lihat dokumen final', 'fileCheck', ''), more: role === 'ICT' ? showCredentials(view) : NO_ACTIONS });
    }
    if (phase === 'rejected') {
        if (isAdministrativeClosure(view)) {
            const reason = view.administrativeClosureReason?.trim();
            return step({
                tone: 'navy',
                icon: 'xC',
                title: closureLabel(view),
                sub: `${reason ? `Alasan: ${reason}. ` : ''}${view.accessKept
                    ? 'Akses yang sudah diberikan sebelumnya tidak berubah.'
                    : 'Tidak ada akses atau kredensial yang diberikan. Silakan buat tiket baru bila masih dibutuhkan.'}`,
                more: view.accessKept && (role === 'REQUESTER' || role === 'ICT') ? showCredentials(view) : NO_ACTIONS,
            });
        }
        if (view.accessKept) {
            return step({
                tone: 'navy', icon: 'xC', title: `Permintaan dibatalkan, ${keptAccessText(view.eform?.endDate)}`, sub: 'Akses yang diberikan sebelumnya tidak ikut dibatalkan.',
                second: (role === 'REQUESTER' || role === 'ICT') && view.eform?.hasCredentials ? P('showCred', 'Lihat kredensial', 'key', '') : undefined,
            });
        }
        return step({ tone: 'navy', icon: 'xC', title: 'Permintaan ditolak', sub: 'Alasannya ada di percakapan. Silakan buat tiket baru bila masih dibutuhkan.' });
    }

    if (phase === 'draft') {
        if (canSubmitDraft(view)) {
            return step({
                mine: true,
                icon: 'pen',
                title: 'Periksa, TTD, dan kirim draf Synology NAS',
                sub: 'ICT telah menyiapkan draf ini untuk Anda. Periksa detail isian di bawah, lalu tanda tangani dan kirim sendiri.',
            });
        }
        return step({
            tone: 'navy',
            icon: 'hourglass',
            title: 'Menunggu pemohon memeriksa, TTD, dan mengirim',
            sub: 'Pemohon sudah diberi notifikasi untuk memeriksa isian, menandatangani, dan mengirim sendiri.',
        });
    }

    if (role === 'ICT') return forIt(view, step, P, slotsOffered, viewerId);
    if (role === 'REQUESTER') {
        if (phase === 'upload') {
            const latest = latestSignedForm(view);
            if (latest?.status === 'STALE') {
                return step({
                    mine: true, icon: 'upload', title: 'Isian berubah, upload form ber-TTD yang baru',
                    sub: `${latest.revisionReason ?? 'Isian diubah'}. Form yang lama tidak berlaku.`,
                    primary: P('uploadSigned', 'Upload form ber-TTD', 'upload', 'efb'),
                    second: P('downloadForm', 'Unduh PDF', 'download', ''),
                    more: [P('printForm', 'Cetak form', 'printer', '')],
                });
            }
            const revReason = latest?.status === 'REVISION_REQUESTED' ? latest.revisionReason : null;
            return step({
                mine: true,
                icon: 'upload',
                title: revReason ? 'ICT minta form diperbaiki' : 'TTD digital, tanpa cetak atau cetak dan TTD basah',
                sub: revReason ? `Alasan: ${revReason}` : 'Unduh PDF untuk TTD digital di HP/laptop, atau cetak dan tanda tangani. PDF, JPG atau PNG, maksimal 3 file.',
                primary: P('uploadSigned', 'Upload form ber-TTD', 'upload', 'efb'),
                second: P('downloadForm', 'Unduh PDF', 'download', ''),
                more: [P('printForm', 'Cetak form', 'printer', '')],
            });
        }
        if (phase === 'schedule' && slotsOffered) {
            return step({ mine: true, icon: 'cal', title: 'Pilih waktu pemasangan', sub: 'IT mengusulkan beberapa waktu. Pilih yang Anda bisa, atau minta waktu lain.', primary: P('pickSlot', 'Pilih waktu', 'cal', 'navy') });
        }
        if (phase === 'confirm') {
            return view.kind === 'HARDWARE'
                ? step({ mine: true, icon: 'checkC', title: 'Apakah perangkat sudah terpasang dan berfungsi?', sub: 'Tekan "Ya" untuk menutup tiket. Ada masalah? Pilih "Ada kendala".', primary: P('confirm', 'Ya, sudah berfungsi', 'check', 'green'), second: P('reportIssue', 'Ada kendala', 'alert', '') })
                : step({
                    mine: true, icon: 'key', title: 'Akses Anda sudah aktif — silakan dicoba', sub: 'Berhasil login? Tekan "Ya". Gagal? Pilih "Akses belum berfungsi".',
                    primary: P('confirm', 'Ya, berhasil', 'check', 'green'), second: P('reportIssue', ISSUE_LABEL, 'alert', ''),
                    more: showCredentials(view),
                });
        }
    }
    if (role === 'APPROVER_CURRENT' && (phase === 'appr_mgr' || phase === 'appr_gm')) {
        return step({
            mine: true, icon: 'pen', title: 'Pemohon meminta persetujuan Anda',
            sub: 'Tekan tombol hijau untuk melihat ringkasan, lalu setujui atau tolak di sana. Ada pertanyaan? Tulis di chat.',
            primary: P('approve', 'Periksa & setujui', 'pen', 'green'),
        });
    }
    const missedSchedule = phase === 'install' && Boolean(view.installScheduleMissed) && view.hardware?.schedule?.status !== 'IN_PROGRESS';
    return step({
        tone: 'navy',
        icon: 'hourglass',
        title: missedSchedule ? 'Jadwal pemasangan terlewat' : `Sedang diproses: menunggu ${waitingFor(view)}`,
        sub: missedSchedule ? 'Jadwal pemasangan sudah melewati waktu yang disepakati. Tim IT akan segera menindaklanjuti atau menjadwalkan ulang.' : 'Tidak ada yang perlu Anda lakukan sekarang. Anda akan diberi notifikasi.',
        missedSchedule,
    });
}

function canPickSlot(schedule: NonNullable<RequestFlowView['hardware']>['schedule'] | undefined): boolean {
    return schedule?.status === 'PROPOSED_AWAITING_USER' && schedule.chosen === null && schedule.slots.length > 0;
}

/** Who the request waits for, in words the page can show to anyone. */
function waitingFor(view: RequestFlowView): string {
    switch (view.phase) {
        case 'draft': return 'pemohon memeriksa, TTD, dan mengirim';
        case 'upload': return 'pemohon mengunggah form ber-TTD';
        case 'appr_mgr': return `tanda tangan ${flowApprovalLabels(view).manager.toLowerCase()}`;
        case 'appr_gm': return `tanda tangan ${flowApprovalLabels(view).gm}`;
        case 'schedule': return canPickSlot(view.hardware?.schedule) ? 'pemohon memilih jadwal' : 'IT menyiapkan jadwal';
        case 'confirm': return 'konfirmasi pemohon';
        default: return view.accessIssue ? 'tim IT memeriksa akses Anda' : 'tim IT';
    }
}

/**
 * The access is given and the ticket is RESOLVED: nobody has to confirm anything. Until the ticket closes by itself the
 * requester (or ICT for them) can say it does not work. Renewing stays one click away, as after closing.
 */
function whileResolved(view: RequestFlowView, step: Make, P: Action): NextStep {
    const closesAt = view.resolved?.autoCloseAt ? slotLabel.format(new Date(view.resolved.autoCloseAt)) : null;
    const document: StepAction = { act: 'tabDoc', label: 'Dokumen final', icon: 'fileCheck' };
    if (view.viewerRoleInFlow === 'REQUESTER') {
        const credentials = Boolean(view.eform?.hasCredentials);
        return step({
            icon: 'key', title: 'Akses sudah aktif', sub: closesAt ? `Tiket tertutup otomatis ${closesAt}.` : '',
            primary: credentials ? P('showCred', 'Lihat kredensial', 'key') : { ...document, cls: 'efb' },
            second: P('reportIssue', ISSUE_LABEL, 'alert', ''),
            more: view.eform?.endDate ? [{ act: 'renew', label: 'Perpanjang akses', icon: 'refresh' }] : NO_ACTIONS,
        });
    }
    const ict = view.viewerRoleInFlow === 'ICT';
    const title = !ict ? 'Akses sudah diberikan' : closesAt ? `Akses diberikan, tiket tertutup otomatis ${closesAt}` : 'Akses diberikan';
    return step({
        tone: 'navy', icon: 'checkC', title, sub: '', second: { ...document, cls: '' },
        more: ict ? [...showCredentials(view), { act: 'reportIssue', label: ISSUE_LABEL, icon: 'alert' }] : NO_ACTIONS,
    });
}

type Make = (o: Partial<NextStep> & Pick<NextStep, 'icon' | 'title' | 'sub'>) => NextStep;
type Action = (act: string, label: string, icon: string, cls?: string) => StepAction;

const ITEM_EDIT_PHASES: ReadonlyArray<RequestFlowView['phase']> = ['review', 'appr_mgr', 'appr_gm', 'procure', 'delivery', 'schedule'];

export const canEditItems = (view: RequestFlowView): boolean =>
    view.kind === 'HARDWARE' && view.viewerRoleInFlow === 'ICT' && ITEM_EDIT_PHASES.includes(view.phase);

function forIt(view: RequestFlowView, step: Make, P: Action, slotsOffered: boolean, viewerId?: string): NextStep {
    const { phase } = view;
    const schedule = view.hardware?.schedule ?? null;
    const editMore: StepAction[] = canEditItems(view)
        ? [{ act: 'editItems', label: 'Ubah / ganti barang', icon: 'pen' }] : NO_ACTIONS;
    switch (phase) {
        case 'upload':
            return step({
                tone: 'navy',
                icon: 'hourglass',
                title: 'Menunggu form ber-TTD',
                sub: latestSignedForm(view)?.status === 'STALE'
                    ? `${latestSignedForm(view)?.revisionReason ?? 'Isian diubah'}, jadi form yang lama tidak berlaku. Pemohon perlu mengupload form yang baru.`
                    : view.accessIssue ? `${ISSUE_LABEL}: ${view.accessIssue.note}` : 'Pemohon belum mengunggah form yang sudah ditandatangani.',
                second: P('fulfill', 'Berikan akses', 'key', ''),
                more: [
                    ...showCredentials(view),
                    { act: 'resolveWithoutRequester', label: view.grantedBy ? 'Tutup tanpa form baru' : 'Tutup tanpa pemberian akses', icon: 'xC' },
                ],
            });
        case 'review':
            return step({
                mine: true, icon: 'shield', title: 'Tinjau permintaan ini', sub: 'Periksa barang, ubah bila perlu, lalu pilih siapa yang harus menyetujui.',
                primary: P('review', 'Tinjau sekarang', 'shield'), more: [{ act: 'rejectIT', label: 'Tolak permintaan', icon: 'xC', danger: true }],
            });
        case 'appr_mgr':
        case 'appr_gm':
            return step({
                tone: 'navy', icon: 'pen', title: `Menunggu tanda tangan ${phase === 'appr_mgr' ? flowApprovalLabels(view).manager.toLowerCase() : flowApprovalLabels(view).gm}`,
                ...(view.kind === 'EFORM' ? {
                    sub: 'Form ber-TTD lengkap sudah diterima? Langsung berikan akses.',
                    second: P('fulfill', 'Berikan akses', 'key', ''), more: [{ act: 'remind', label: 'Ingatkan', icon: 'bell' }],
                } : {
                    sub: 'Tidak ada yang perlu Anda lakukan. Bila form ber-TTD dikirim lewat chat atau kertas, pakai "Selesaikan dengan form ber-TTD".',
                    second: P('remind', 'Ingatkan', 'bell', ''), more: [{ act: 'paper', label: 'Selesaikan dengan form ber-TTD', icon: 'upload' }, ...editMore],
                }),
            });
        case 'procure':
            return step({ mine: true, icon: 'package', title: 'Catat pembelian barang', sub: 'Isi vendor & biaya. Barang tidak tersedia? Ganti dulu lewat "Ubah barang".', primary: P('procure', 'Catat pembelian', 'package'), second: P('editItems', 'Ubah barang', 'pen', '') });
        case 'delivery':
            return step({ mine: true, icon: 'truck', title: 'Barang sudah sampai di IT?', sub: 'Tekan setelah barang diterima gudang IT.', primary: P('arrived', 'Ya, barang sudah tiba', 'truck'), more: editMore });
        case 'schedule': {
            if (slotsOffered && schedule) {
                return step({
                    tone: 'navy', icon: 'cal', title: 'Menunggu pemohon memilih jadwal',
                    sub: `Usulan: ${schedule.slots.map((s) => slotLabel.format(new Date(s.start))).join(' / ')}`,
                    second: P('resolveWithoutRequester', 'Resolved', 'check', ''),
                    more: [{ act: 'pickSlot', label: 'Pilih atas nama pemohon', icon: 'cal' }, ...editMore],
                });
            }
            const stock = view.hardwareSource === 'IT_STOCK';
            return step({
                mine: true, icon: 'cal',
                title: view.rescheduleCount
                    ? `Pemohon minta waktu lain (${view.rescheduleCount}/${RESCHEDULE_LIMIT})`
                    : stock ? 'Usulkan jadwal, atau serahkan langsung' : 'Usulkan jadwal pemasangan',
                sub: view.rescheduleCount
                    ? 'Kirim pilihan waktu yang baru.'
                    : stock
                        ? 'Barang dari Stok IT. Barang yang tidak perlu dipasang bisa langsung diserahkan tanpa jadwal.'
                        : 'Pilih teknisi dan 1–3 pilihan waktu; pemohon tinggal memilih.',
                primary: P('schedule', 'Usulkan jadwal', 'cal'),
                ...(stock ? { second: P('directHandover', 'Serahkan langsung', 'packageCheck', '') } : {}),
                more: [{ act: 'resolveWithoutRequester', label: 'Selesaikan tanpa respons pemohon', icon: 'check' }, ...editMore],
            });
        }
        case 'install': {
            const running = schedule?.status === 'IN_PROGRESS';
            const missedSchedule = Boolean(!running && view.installScheduleMissed);
            const when = schedule && schedule.chosen !== null ? slotLabel.format(new Date(schedule.slots[schedule.chosen].start)) : '';
            // Only the assigned technician starts an installation, while any site ICT can finish it (#6).
            const otherTechnician = Boolean(!running && viewerId && schedule?.technicianId && schedule.technicianId !== viewerId);
            const unstartedMore: StepAction[] = [
                { act: 'reschedule', label: 'Ubah jadwal', icon: 'cal' },
                { act: 'resolveWithoutRequester', label: 'Selesaikan tanpa respons pemohon', icon: 'check' },
            ];
            if (otherTechnician) {
                return step({
                    mine: true, icon: 'wrench', title: `Pemasangan ${when}`,
                    sub: missedSchedule
                        ? `Jadwal sudah terlewat — dijadwalkan ke ${schedule?.technicianName ?? 'teknisi IT'}; ICT site dapat menyelesaikan jika sudah terpasang.`
                        : `Dijadwalkan ke ${schedule?.technicianName ?? 'teknisi IT'} untuk memulai; ICT site dapat menyelesaikan jika sudah terpasang.`,
                    missedSchedule,
                    primary: P('installDone', 'Selesaikan pemasangan', 'barcode'),
                    more: unstartedMore,
                });
            }
            return running
                ? step({ mine: true, icon: 'wrench', title: 'Pemasangan sedang berjalan', sub: 'Selesai? Catat barcode aset dan foto serah terima.', primary: P('installDone', 'Selesaikan pemasangan', 'barcode') })
                : step({
                    mine: true, icon: 'wrench', title: `Pemasangan ${when}`,
                    sub: missedSchedule
                        ? `Jadwal sudah terlewat (${schedule?.technicianName ?? 'IT'}). Segera mulai pemasangan atau ubah jadwal.`
                        : `Teknisi ${schedule?.technicianName ?? 'IT'}. Tekan saat mulai bekerja di lokasi.`,
                    missedSchedule,
                    primary: P('startInstall', 'Mulai pemasangan', 'wrench'), more: unstartedMore,
                });
        }
        case 'fulfill':
            if (view.accessIssue) {
                return step({
                    mine: true, icon: 'alert', title: `${ISSUE_LABEL}: ${view.accessIssue.note}`, sub: 'Perbaiki akses, lalu simpan data akses yang benar.',
                    primary: P('fulfill', 'Perbaiki akses', 'key', 'green'), more: showCredentials(view),
                });
            }
            if (view.eform?.approvalMode === 'PAPER_UPLOAD') {
                const latest = latestSignedForm(view);
                const optional = needsNoSignedForm(view);
                const hasUploads = Boolean(latest) && !(optional && latest?.status !== 'PENDING_REVIEW');
                return step({
                    mine: true,
                    icon: 'check',
                    title: optional && !hasUploads ? 'Permintaan siap diproses' : 'Form ber-TTD sudah masuk',
                    sub: optional && !hasUploads ? 'Permintaan ini tidak memerlukan TTD.' : '',
                    primary: P('fulfill', 'Berikan akses', 'key', 'green'),
                    ...(hasUploads ? { second: P('reviseSigned', 'Minta revisi', 'undo', '') } : {}),
                });
            }
            return step({
                mine: true, icon: 'key', title: 'Berikan akses', sub: 'Aktifkan akses di sistem, lalu simpan kredensialnya di sini (terenkripsi).',
                primary: P('fulfill', givesNoCredentials(view.eform?.formType ?? '') ? 'Akses sudah aktif' : 'Isi kredensial', 'key'),
            });
        case 'confirm':
            return step({
                tone: 'navy', icon: 'hourglass', title: 'Menunggu konfirmasi pemohon', sub: AUTO_CLOSE_NOTE,
                more: [{ act: 'confirmOnBehalf', label: 'Konfirmasi atas nama pemohon', icon: 'check' }, ...showCredentials(view)],
            });
        default:
            return step({ tone: 'navy', icon: 'hourglass', title: 'Sedang diproses', sub: '' });
    }
}
