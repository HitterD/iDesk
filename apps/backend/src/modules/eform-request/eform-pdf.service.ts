import { drawFlowApprovals, drawPaperApprovalSlots } from './eform-flow-approval-pdf';
import type { ApprovalRoute } from '../request-flow/domain/approval-route';
import { Injectable, Logger } from '@nestjs/common';
import * as PDFDocument from 'pdfkit';
import * as QRCode from 'qrcode';
import { EFormRequest, EFormStatus, EFormType } from './entities';
import { resolveSantosLogoPath } from '../../shared/core/utils/brand-logo.util';
import { EFORM_DOCUMENT_CODE } from './eform-document-number';
import { drawFieldGrid, drawWrappedBox, drawWrappedRows, type GridCell } from './eform-pdf-wrap';

export interface DecryptedCredentialData {
  username?: string;
  password?: string;
  vpnServer?: string;
  notes?: string;
  provisionedAt?: Date;
  accessCreatedAt?: Date;
  accessExpiresAt?: Date;
  provisionedByName?: string;
}

const formatDateId = (dateObj?: Date | string | null): string => {
  if (!dateObj) return '-';
  const d = typeof dateObj === 'string' ? new Date(dateObj) : dateObj;
  if (isNaN(d.getTime())) return '-';
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${day}-${month}-${year}`;
};

/** The unified request's document identity, printed bottom-right: a QR of `<ticketNumber>/v<N>` and the version. */
export interface DocumentFooter { qrText: string; version: number; route?: ApprovalRoute | null; paperApprovalSlots?: boolean }

const FOOTER_QR_SIZE = 46;
const FOOTER_Y = 770;
/** The body must end above the footer (or above this line when there is none); a longer body is scaled down to fit. */
const BODY_LIMIT_WITH_FOOTER = FOOTER_Y - 6;
const BODY_LIMIT_NO_FOOTER = 820;
const PAGE_WIDTH = 595;
/** Never shrink below this: smaller text is unreadable, and the per-cell height caps keep every form above it. */
const MIN_SCALE = 0.6;
/** Folders listed on the form; the rest are summarised in one line (the ticket has the full list). */
const NAS_MAX_ROWS = 20;

/** Printed in the number cell of a preview: the real number is taken when the request is submitted. */
export const DRAFT_DOC_NO = 'DRAFT - belum bernomor';

/** Above this many characters the document number is printed smaller so it fits the header cell. */
const DOC_NO_FIT_CHARS = 18;

@Injectable()
export class EFormPdfService {
  private readonly logger = new Logger(EFormPdfService.name);

  async generatePdf(eformRequest: EFormRequest, credential?: DecryptedCredentialData, footer?: DocumentFooter): Promise<Buffer> {
    // Rendered up front: pdfkit is synchronous, the QR encoder is not.
    const qrPng = footer ? await QRCode.toBuffer(footer.qrText, { margin: 0, width: FOOTER_QR_SIZE * 4 }) : null;
    const first = await this.render(eformRequest, credential, footer, qrPng, 1);
    const limit = footer ? BODY_LIMIT_WITH_FOOTER : BODY_LIMIT_NO_FOOTER;
    if (first.bottom <= limit) return first.buffer;
    // Long answers: draw the same form smaller so the signatures, the ICT block and the QR all stay on the page.
    return (await this.render(eformRequest, credential, footer, qrPng, Math.max(MIN_SCALE, limit / first.bottom))).buffer;
  }

  /** Draws the form once; `bottom` is where the body ended (unscaled), so the caller can decide whether it fits. */
  private render(
    eformRequest: EFormRequest, credential: DecryptedCredentialData | undefined, footer: DocumentFooter | undefined,
    qrPng: Buffer | null, scale: number,
  ): Promise<{ buffer: Buffer; bottom: number }> {
    return new Promise((resolve, reject) => {
      try {
        let bottom = 0;
        const doc = new PDFDocument({
          size: 'A4',
          margin: 0,
          info: {
            Title: `F-ICT-04 Permintaan Akses VPN - ${eformRequest.requesterName}`,
            Author: 'PT Santos Jaya Abadi - iDesk ICT System',
          },
        });

        const buffers: Buffer[] = [];
        doc.on('data', buffers.push.bind(buffers));
        doc.on('error', reject);
        doc.on('end', () => resolve({ buffer: Buffer.concat(buffers), bottom }));
        // The body is placed by hand and may run past the page before it is scaled: never let pdfkit start a new page.
        doc.page.margins.bottom = -100000;
        if (scale < 1) {
          doc.save();
          doc.translate((PAGE_WIDTH * (1 - scale)) / 2, 0);
          doc.scale(scale);
        }

        // Coordinates & Geometry
        const startX = 35;
        const pageWidth = 525; // usable width (595 - 70)
        const isConfirmed = eformRequest.status === EFormStatus.CONFIRMED;

        // Title and Document No.
        let formTitle = 'Permintaan Akses VPN';
        if (eformRequest.formType === EFormType.WEBSITE) {
          formTitle = 'Permintaan Akses Website';
        } else if (eformRequest.formType === EFormType.NETWORK) {
          formTitle = 'Permintaan Akses Jaringan';
        } else if (eformRequest.formType === EFormType.FLASHDISK) {
          formTitle = 'Permintaan Akses Flashdisk';
        } else if (eformRequest.formType === EFormType.EMAIL) {
          formTitle = 'Permintaan Akun Email Baru';
        } else if (eformRequest.formType === EFormType.SYNOLOGY_NAS) {
          formTitle = 'Permintaan Akses Synology NAS';
        }
        // The running number; the bare form code only for a request numbered before it existed (never submitted).
        const docNo = eformRequest.documentNumber
          || (eformRequest.status === EFormStatus.DRAFT ? DRAFT_DOC_NO : EFORM_DOCUMENT_CODE[eformRequest.formType] || EFORM_DOCUMENT_CODE[EFormType.VPN]);

        const formattedCreatedDate = formatDateId(eformRequest.createdAt);

        // ==========================================
        // 1. TOP HEADER TABLE
        // ==========================================
        const headerY = 32;
        const headerH = 48;
        const col1W = 85;
        const col3W = 145;
        const col2W = pageWidth - col1W - col3W; // 295

        // Outer header box
        doc.rect(startX, headerY, pageWidth, headerH).lineWidth(1).stroke('#000000');
        // Vertical dividers
        doc.moveTo(startX + col1W, headerY).lineTo(startX + col1W, headerY + headerH).stroke('#000000');
        doc.moveTo(startX + col1W + col2W, headerY).lineTo(startX + col1W + col2W, headerY + headerH).stroke('#000000');

        // Column 1: Logo & Company Name
        const logoPath = resolveSantosLogoPath();
        try {
          if (!logoPath) throw new Error('santos-logo.png not found');
          doc.image(logoPath, startX + (col1W - 32) / 2, headerY + 3.5, { fit: [32, 27], align: 'center', valign: 'center' });
        } catch (err) {
          // Never fail the whole document over the logo; render the header without it.
          this.logger.warn(`PDF header rendered without logo: ${(err as Error).message}`);
        }

        doc.font('Helvetica-Bold').fontSize(5.2).fillColor('#000000')
          .text('PT SANTOS JAYA ABADI', startX, headerY + 34, { width: col1W, align: 'center' });

        // Column 2: Form Title
        doc.font('Helvetica-Bold').fontSize(11).fillColor('#000000')
          .text('FORM', startX + col1W, headerY + 10, { width: col2W, align: 'center' });
        doc.font('Helvetica-Bold').fontSize(13).fillColor('#000000')
          .text(formTitle, startX + col1W, headerY + 25, { width: col2W, align: 'center' });

        // Column 3: Document Meta (4 rows)
        const rowH = headerH / 4;
        for (let i = 1; i < 4; i++) {
          doc.moveTo(startX + col1W + col2W, headerY + i * rowH).lineTo(startX + pageWidth, headerY + i * rowH).stroke('#000000');
        }

        const metaX = startX + col1W + col2W + 6;
        const valX = startX + col1W + col2W + 72;
        doc.font('Helvetica').fontSize(7.5).fillColor('#000000');

        doc.text('Dokumen No.', metaX, headerY + 2.5);
        // Long hand-edited numbers shrink to stay on one line of the meta column.
        doc.fontSize(docNo.length > DOC_NO_FIT_CHARS ? 6 : 7.5).text(`: ${docNo}`, valX, headerY + 2.5, { lineBreak: false });
        doc.fontSize(7.5);

        doc.text('Revisi No.', metaX, headerY + rowH + 2.5);
        doc.text(': 00', valX, headerY + rowH + 2.5);

        doc.text('Halaman', metaX, headerY + rowH * 2 + 2.5);
        doc.text(': 1/1', valX, headerY + rowH * 2 + 2.5);

        doc.text('Berlaku Tgl.', metaX, headerY + rowH * 3 + 2.5);
        doc.text(`: ${formattedCreatedDate}`, valX, headerY + rowH * 3 + 2.5);

        // ==========================================
        // 2. PEMOHON SECTION
        // ==========================================
        let curY = headerY + headerH + 16;
        doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#000000').text('PEMOHON', startX, curY);

        curY += 14;
        const secret = (value: string | undefined, fallback: string): GridCell =>
          ({ label: '', value: value || fallback, bold: Boolean(value), muted: !value });
        const email = eformRequest.requesterEmail || `${eformRequest.requesterName.toLowerCase().replace(/\s+/g, '.')}@kapalapi.co.id`;
        const division = String(eformRequest.formData?.divisi ?? '').trim();
        const pemohonEnd = drawFieldGrid(doc, startX, curY, pageWidth, [
          { left: { label: 'Nama:', value: eformRequest.requesterName || '-', bold: true }, right: { label: 'Nomor HP:', value: '-' } },
          { left: { label: 'E-mail:', value: email }, right: { ...secret(credential?.vpnServer, 'Diisi oleh ICT'), label: 'IP Server:' } },
          { left: { label: 'Jabatan:', value: eformRequest.requesterJobTitle || 'Staff' }, right: { ...secret(credential?.username, 'Diisi oleh ICT'), label: 'Username:' } },
          { left: { label: 'Departemen:', value: eformRequest.requesterDepartment || '-' }, right: { ...secret(credential?.password, isConfirmed ? '-' : 'Diisi oleh ICT'), label: 'Password:' } },
          { left: { label: 'Divisi:', value: division || '-' } },
        ]);

        // ==========================================
        // 3. DETAIL AKSES SECTION
        // ==========================================
        curY = pemohonEnd + 16;
        doc.fillColor('#000000').font('Helvetica-Bold').fontSize(9.5).text('DETAIL AKSES', startX, curY);

        curY += 13;

        let nextDetailY = curY;
        if (eformRequest.formType === EFormType.VPN) {
          doc.font('Helvetica').fontSize(8).text('Kebutuhan Akses:', startX, curY);

          const vpnReqType = eformRequest.formData?.kebutuhanAkses || 'Remote PC Kantor';
          const isRemotePC = vpnReqType === 'Remote PC Kantor';
          const isJaringan = vpnReqType === 'Akses Jaringan Kantor' || vpnReqType === 'Jaringan Kantor';

          // Checkbox 1: Remote PC Kantor
          const cb1Y = curY;
          const cbX = startX + 90;
          doc.rect(cbX, cb1Y + 1, 8.5, 8.5).lineWidth(0.75).stroke('#000000');
          if (isRemotePC) {
            doc.font('Helvetica-Bold').fontSize(7.5).text('v', cbX + 2, cb1Y + 1);
          }
          doc.font('Helvetica-Bold').fontSize(8).text('Remote PC Kantor', cbX + 13, cb1Y + 1);
          doc.font('Helvetica').fontSize(6.5).fillColor('#334155')
            .text('(Perangkat yang terkoneksi menggunakan VPN digunakan untuk melakukan remote ke PC anda di kantor. Aplikasi kantor diakses melalui PC kantor.)', cbX + 95, cb1Y + 1, { width: 340 });

          // Checkbox 2: Jaringan Kantor
          const cb2Y = curY + 16;
          doc.fillColor('#000000').rect(cbX, cb2Y + 1, 8.5, 8.5).lineWidth(0.75).stroke('#000000');
          if (isJaringan) {
            doc.font('Helvetica-Bold').fontSize(7.5).text('v', cbX + 2, cb2Y + 1);
          }
          doc.font('Helvetica-Bold').fontSize(8).text('Jaringan Kantor', cbX + 13, cb2Y + 1);
          doc.font('Helvetica').fontSize(6.5).fillColor('#334155')
            .text('(Perangkat yang terkoneksi menggunakan VPN digunakan untuk akses jaringan kantor. Aplikasi kantor diakses menggunakan perangkat yang terkoneksi menggunakan VPN.)', cbX + 95, cb2Y + 1, { width: 340 });

          nextDetailY = cb2Y + 18;
          if (eformRequest.formData?.hostname) {
            doc.fillColor('#000000').font('Helvetica').fontSize(8).text('Hostname PC:', startX, nextDetailY + 2);
            const hostH = drawWrappedBox(doc, String(eformRequest.formData.hostname), startX + 65, nextDetailY, 160, { fontSize: 8, minH: 14 });
            nextDetailY += hostH + 4;
          }
        } else if (eformRequest.formType === EFormType.WEBSITE) {
          doc.font('Helvetica').fontSize(8).text('Website / URL:', startX, curY);
          const boxH = drawWrappedBox(doc, eformRequest.requestedWebsites || '-', startX + 65, curY - 2, 260, { minH: 24 });
          nextDetailY = curY - 2 + boxH + 4;
        } else if (eformRequest.formType === EFormType.NETWORK) {
          doc.font('Helvetica').fontSize(8).text('Target Jaringan:', startX, curY);
          const boxH = drawWrappedBox(doc, eformRequest.networkPurpose || '-', startX + 65, curY - 2, 260, { minH: 24 });
          nextDetailY = curY - 2 + boxH + 4;
        } else if (eformRequest.formType === EFormType.FLASHDISK) {
          const hostname = eformRequest.formData?.hostname || '-';
          const accessLevel = eformRequest.formData?.accessLevel === 'READ_WRITE' ? 'Read & Write (Baca & Tulis)' : 'Read Only (Hanya Baca)';
          const flashdiskInfo = eformRequest.formData?.flashdiskInfo || '-';

          doc.font('Helvetica').fontSize(8).text('Hostname PC:', startX, curY);
          doc.font('Helvetica').fontSize(8).text('Tipe Akses:', startX + 195, curY);
          const fdTop = Math.max(
            drawWrappedBox(doc, hostname, startX + 65, curY - 2, 120, { font: 'Helvetica-Bold' }),
            drawWrappedBox(doc, accessLevel, startX + 245, curY - 2, 140, { font: 'Helvetica-Bold' }),
          );
          const infoY = curY - 2 + fdTop + 4;
          doc.font('Helvetica').fontSize(8).text('Info Media USB:', startX, infoY + 2);
          const infoH = drawWrappedBox(doc, flashdiskInfo, startX + 65, infoY, 320);
          nextDetailY = infoY + infoH + 5;
        } else if (eformRequest.formType === EFormType.EMAIL) {
          const proposedEmail = eformRequest.formData?.proposedEmail || '-';
          const emailDomain = eformRequest.formData?.emailDomain || '@kapalapi.co.id';
          const fullEmail = proposedEmail.includes('@') ? proposedEmail : `${proposedEmail}${emailDomain}`;
          const accountType = eformRequest.formData?.accountType === 'SHARING' ? 'Sharing / Departemen' : 'Personal / Karyawan';

          doc.font('Helvetica').fontSize(8).text('Usulan Email:', startX, curY);
          doc.font('Helvetica').fontSize(8).text('Tipe Akun:', startX + 235, curY);
          const mailTop = Math.max(
            drawWrappedBox(doc, fullEmail, startX + 65, curY - 2, 160, { font: 'Helvetica-Bold' }),
            drawWrappedBox(doc, accountType, startX + 285, curY - 2, 120, { font: 'Helvetica-Bold' }),
          );
          const infoY = curY - 2 + mailTop + 4;
          doc.font('Helvetica').fontSize(8).text('Keterangan:', startX, infoY + 2);
          const noteH = drawWrappedBox(doc, 'Nama akun dan mailbox resmi dikonfigurasikan serta diterbitkan oleh Divisi ICT.', startX + 65, infoY, 340, { fontSize: 7, color: '#334155' });
          nextDetailY = infoY + noteH + 5;
        } else if (eformRequest.formType === EFormType.SYNOLOGY_NAS) {
          const selections = Array.isArray(eformRequest.formData?.nasSelections) ? eformRequest.formData.nasSelections : [];

          if (selections.length > 0) {
            doc.font('Helvetica-Bold').fontSize(8).fillColor('#000000').text('Daftar Folder Synology NAS yang Diminta:', startX, curY);

            const tableY = curY + 12;
            const columns = [
              { width: 22, value: (r: Record<string, string>) => r.no, center: true },
              { width: 85, value: (r: Record<string, string>) => r.nas, bold: true },
              { width: 215, value: (r: Record<string, string>) => r.path },
              { width: 118, value: (r: Record<string, string>) => r.access, bold: true },
            ];
            const headH = drawWrappedRows(doc, startX, tableY, columns, [
              { no: 'No', nas: 'Lokasi NAS', path: 'Direktori / Path Folder', access: 'Hak Akses' },
            ]);
            const shown = selections.slice(0, NAS_MAX_ROWS);
            const endY = drawWrappedRows(doc, startX, headH, columns, shown.map((sel: any, idx: number) => ({
              no: String(idx + 1),
              nas: String(sel.nasName || sel.nasId || 'NAS'),
              path: String(sel.folderPath || '-'),
              access: sel.accessLevel === 'READ_WRITE' ? 'Read & Write' : 'Read Only',
            })));
            nextDetailY = endY + 8;
            if (selections.length > shown.length) {
              doc.font('Helvetica-Oblique').fontSize(7).fillColor('#334155')
                .text(`... dan ${selections.length - shown.length} folder lainnya (rincian lengkap ada di tiket)`, startX, endY + 3, { width: pageWidth, lineBreak: false });
              doc.fillColor('#000000');
              nextDetailY = endY + 16;
            }
          } else {
            const folderPath = eformRequest.formData?.folderPath || '-';
            const accessLevel = eformRequest.formData?.accessLevel === 'READ_WRITE' ? 'Read & Write (Baca & Tulis)' : 'Read Only (Hanya Baca)';

            doc.font('Helvetica').fontSize(8).text('Folder / Path NAS:', startX, curY);
            doc.font('Helvetica').fontSize(8).text('Hak Akses:', startX + 270, curY);
            const nasTop = Math.max(
              drawWrappedBox(doc, folderPath, startX + 80, curY - 2, 180, { font: 'Helvetica-Bold' }),
              drawWrappedBox(doc, accessLevel, startX + 320, curY - 2, 130, { font: 'Helvetica-Bold' }),
            );
            const infoY = curY - 2 + nasTop + 4;
            doc.font('Helvetica').fontSize(8).text('Tipe Akses:', startX, infoY + 2);
            const typeH = drawWrappedBox(doc, 'Akun Sharing / Shared Folder Network Attached Storage (NAS)', startX + 80, infoY, 370);
            nextDetailY = infoY + typeH + 5;
          }
        } else {
          nextDetailY = curY + 28;
        }

        // Dari, Sampai, Alasan boxes
        const dateBoxX = startX + 65;
        const dateBoxW = 260;

        // Dari
        const dariY = nextDetailY;
        doc.fillColor('#000000').font('Helvetica').fontSize(8).text('Dari:', startX, dariY + 2);
        doc.rect(dateBoxX, dariY, dateBoxW, 14).lineWidth(0.6).stroke('#000000');
        doc.font('Helvetica').fontSize(8).text(formatDateId(eformRequest.formData?.dariTanggal), dateBoxX + 6, dariY + 3);

        // Sampai
        const sampaiY = dariY + 17;
        doc.text('Sampai:', startX, sampaiY + 2);
        doc.rect(dateBoxX, sampaiY, dateBoxW, 14).lineWidth(0.6).stroke('#000000');
        const sampaiVal = eformRequest.formData?.sampaiTanggal ? formatDateId(eformRequest.formData?.sampaiTanggal) : 'Permanen';
        doc.font('Helvetica').fontSize(8).text(sampaiVal, dateBoxX + 6, sampaiY + 3);

        // Alasan
        const alasanY = sampaiY + 17;
        doc.text('Alasan:', startX, alasanY + 2);
        const alasanH = drawWrappedBox(doc, String(eformRequest.formData?.alasan || '-'), dateBoxX, alasanY, dateBoxW, { minH: 26 });

        // ==========================================
        // 4. SYARAT & KETENTUAN SECTION
        // ==========================================
        curY = alasanY + alasanH + 9;
        let termsTitle = 'Syarat & Ketentuan Akses VPN PT.SANTOS JAYA ABADI';
        let termsAgreement = 'Saya mengerti dan menyetujui Syarat & Ketentuan Akses VPN PT.SANTOS JAYA ABADI';
        let termsPoints = [
          '1. Divisi ICT tidak bertanggung jawab terhadap pelanggaran keamanan maupun upaya perusakan komputer dan/atau perangkat lain yang anda gunakan selama terhubung dengan menggunakan VPN. Semua masalah lisensi yang mungkin akan menimbulkan biaya karena penggunaan aplikasi ilegal saat terhubung ke VPN merupakan tanggung jawab pemohon sepenuhnya. Akses ke VPN PT.SANTOS JAYA ABADI hanya boleh digunakan untuk hal-hal yang berkaitan dengan pekerjaan. Software VPN beserta kredensialnya tidak boleh dibagikan oleh pemohon kepada pihak lain dalam kondisi apapun. Pemohon tidak diperkenankan menggunakan aplikasi remote service pihak ketiga (Misal: TeamViewer, LogMeIn, GoToMyPC, peer-to-peer networking, dll) saat terhubung ke VPN PT.SANTOS JAYA ABADI.',
          '2. Semua akses ke jaringan VPN PT.SANTOS JAYA ABADI tercatat dan diawasi.',
          '3. Komputer yang digunakan untuk terhubung ke VPN wajib terpasang antivirus dan memiliki database up to date.',
          '4. Pemohon yang diberi akses VPN berkewajiban untuk menjaga kerahasiaan data dan/atau informasi milik perusahaan, apabila terbukti dengan sengaja dan/atau karena kelalaian menyebabkan kerugian dan/atau potensi kerugian bagi perusahaan,maka dengan ini pemohon menyatakan bersedia diberi sangsi sesuai peraturan perusahaan yang berlaku.',
          '5. Semua insiden terkait keamanan informasi yang terjadi selama menggunakan dan atau memiliki akses VPN wajib dilaporkan kepada pihak ICT. Contoh: kehilangan laptop yang terpasang akses VPN, laptop yang digunakan terkena malware, dsb.',
        ];

        if (eformRequest.formType === EFormType.WEBSITE) {
          termsTitle = 'Syarat & Ketentuan Akses Website PT.SANTOS JAYA ABADI';
          termsAgreement = 'Saya mengerti dan menyetujui Syarat & Ketentuan Akses Website PT.SANTOS JAYA ABADI';
          termsPoints = [
            '1. Pembukaan akses website/domain hanya diperkenankan untuk keperluan pekerjaan resmi dan operasional perusahaan. Penggunaan untuk konten terlarang, aktivitas ilegal, atau kepentingan pribadi di luar pekerjaan merupakan tanggung jawab pemohon sepenuhnya.',
            '2. Semua aktivitas lalu lintas data dan penjelajahan situs melalui jaringan perusahaan tercatat dan diawasi sesuai kebijakan keamanan ICT.',
            '3. Perangkat yang digunakan untuk mengakses website wajib mematuhi standar keamanan informasi, bebas malware/adware, dan dilarang mengunduh berkas berbahaya ke jaringan kantor.',
            '4. Pemohon berkewajiban menjaga kerahasiaan informasi internal perusahaan dan dilarang mengunggah (upload) data rahasia/sensitif ke website publik atau pihak ketiga yang tidak diotorisasi.',
            '5. Semua indikasi kebocoran data atau insiden keamanan siber yang bersumber dari akses website wajib segera dilaporkan kepada Divisi ICT.',
          ];
        } else if (eformRequest.formType === EFormType.NETWORK) {
          termsTitle = 'Syarat & Ketentuan Akses Jaringan PT.SANTOS JAYA ABADI';
          termsAgreement = 'Saya mengerti dan menyetujui Syarat & Ketentuan Akses Jaringan PT.SANTOS JAYA ABADI';
          termsPoints = [
            '1. Hak akses ke subnet, IP target, atau resource jaringan internal PT. SANTOS JAYA ABADI hanya digunakan secara sah sesuai lingkup pekerjaan yang diajukan.',
            '2. Seluruh aktivitas koneksi, port session, dan transfer data dalam jaringan diawasi serta tercatat dalam log audit keamanan sistem ICT.',
            '3. Pemohon dilarang keras melakukan aktivitas pemindaian (port scanning), penyadapan data (sniffing), atau memodifikasi konfigurasi jaringan tanpa izin tertulis dari Tim ICT.',
            '4. Pemohon bertanggung jawab penuh menjaga integritas data dan stabilitas perangkat jaringan, serta bersedia menerima sanksi sesuai ketentuan perusahaan apabila terjadi pelanggaran.',
            '5. Segala anomali jaringan, konflik alamat IP, atau indikasi serangan keamanan wajib dilaporkan sesegera mungkin kepada pihak ICT.',
          ];
        } else if (eformRequest.formType === EFormType.FLASHDISK) {
          termsTitle = 'Syarat & Ketentuan Akses Flashdisk PT.SANTOS JAYA ABADI';
          termsAgreement = 'Saya mengerti dan menyetujui Syarat & Ketentuan Akses Flashdisk PT.SANTOS JAYA ABADI';
          termsPoints = [
            '1. Akses port USB / Flashdisk hanya dipergunakan untuk keperluan dinas dan transfer berkas resmi yang berkaitan langsung dengan pekerjaan.',
            '2. Media penyimpanan Flashdisk/USB wajib dipindai (scan) menggunakan antivirus berpembaruan terkini (up-to-date) sebelum membuka atau mentransfer berkas di komputer perusahaan.',
            '3. Dilarang keras memindahkan, menyalin (copy), atau menyebarluaskan data rahasia, informasi kepemilikan (proprietary), maupun data pelanggan perusahaan ke media penyimpanan eksternal pribadi tanpa izin tertulis dari manajemen berwenang.',
            '4. Pemohon bertanggung jawab penuh atas keamanan perangkat kerja dan integritas data dari risiko infeksi malware, ransomware, maupun kebocoran informasi melalui media USB.',
            '5. Segala insiden keamanan seperti kehilangan flashdisk yang memuat berkas kantor atau indikasi serangan malware melalui port USB wajib segera dilaporkan kepada Divisi ICT.',
          ];
        } else if (eformRequest.formType === EFormType.EMAIL) {
          termsTitle = 'Syarat & Ketentuan Akun Email PT.SANTOS JAYA ABADI';
          termsAgreement = 'Saya mengerti dan menyetujui Syarat & Ketentuan Akun Email PT.SANTOS JAYA ABADI';
          termsPoints = [
            '1. Akun email dinas (@kapalapi.co.id) merupakan fasilitas kerja resmi perusahaan dan hanya boleh digunakan untuk urusan pekerjaan.',
            '2. Pemilik/pengguna akun wajib menjaga kerahasiaan password dan tidak diperkenankan membagikan kredensial login kepada pihak lain yang tidak berkepentingan.',
            '3. Dilarang menggunakan email perusahaan untuk keperluan pribadi, pendaftaran layanan non-bisnis, maupun penyebaran konten spam, phishing, atau berkas berbahaya.',
            '4. Seluruh komunikasi dan data pada server email perusahaan merupakan hak milik PT. SANTOS JAYA ABADI dan dapat diaudit sesuai kebijakan kepatuhan ICT.',
            '5. Segala indikasi peretasan, aktivitas mencurigakan, atau kebocoran informasi melalui email wajib segera dilaporkan kepada Divisi ICT.',
          ];
        } else if (eformRequest.formType === EFormType.SYNOLOGY_NAS) {
          termsTitle = 'Syarat & Ketentuan Akses Synology NAS PT.SANTOS JAYA ABADI';
          termsAgreement = 'Saya mengerti dan menyetujui Syarat & Ketentuan Akses Synology NAS PT.SANTOS JAYA ABADI';
          termsPoints = [
            '1. Hak akses ke Shared Folder Synology NAS hanya diberikan untuk menunjang aktivitas kerja dan kolaborasi departemen resmi.',
            '2. Pemohon wajib menjaga integritas dan kerahasiaan berkas yang tersimpan di dalam NAS, serta dilarang menghapus atau memindahkan dokumen kerja penting tanpa konfirmasi pemilik data.',
            '3. Dilarang menyimpan file non-pekerjaan berukuran besar (seperti film, lagu pribadi, game, file installer ilegal) di dalam storage NAS.',
            '4. Akses ke folder penyimpanan NAS dipantau dan diaudit melalui log sistem manajemen berkas Synology.',
            '5. Segala insiden seperti kegagalan sinkronisasi, file corrupt, atau dugaan kebocoran data di shared folder wajib segera dilaporkan ke Divisi ICT.',
          ];
        }

        doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#000000')
          .text(termsTitle, startX, curY);

        curY += 10;
        doc.font('Helvetica').fontSize(6.2).fillColor('#000000');

        termsPoints.forEach((t) => {
          doc.text(t, startX, curY, { width: pageWidth, lineGap: 0.8 });
          curY = doc.y + 2;
        });

        curY += 4;
        doc.font('Helvetica-Bold').fontSize(7).text(termsAgreement, startX, curY);


        // Signatures of Requester
        curY += 14;
        const sigColW = pageWidth / 3;

        doc.font('Helvetica').fontSize(7.5);
        doc.text('Tanggal Permohonan', startX, curY, { width: sigColW, align: 'center' });
        doc.text('Nama Pemohon', startX + sigColW, curY, { width: sigColW, align: 'center' });
        doc.text('Tanda Tangan Pemohon', startX + sigColW * 2, curY, { width: sigColW, align: 'center' });

        // Signature image / lines
        const requesterSig = eformRequest.signatures?.find(s => s.signerRole === 'REQUESTER');
        if (requesterSig?.signatureData && requesterSig.signatureData.startsWith('data:image')) {
          try {
            const base64Data = requesterSig.signatureData.replace(/^data:image\/\w+;base64,/, '');
            const imgBuffer = Buffer.from(base64Data, 'base64');
            doc.image(imgBuffer, startX + sigColW * 2 + (sigColW - 60) / 2, curY + 12, { fit: [60, 28], align: 'center', valign: 'center' });
          } catch (err) {
            this.logger.warn(`Failed rendering requester signature in eform ${eformRequest.id}: ${(err as Error).message}`);
          }
        }

        const sigLineY = curY + 44;
        doc.moveTo(startX + 15, sigLineY).lineTo(startX + sigColW - 15, sigLineY).dash(2, { space: 2 }).stroke('#64748B').undash();
        doc.moveTo(startX + sigColW + 15, sigLineY).lineTo(startX + sigColW * 2 - 15, sigLineY).dash(2, { space: 2 }).stroke('#64748B').undash();
        doc.moveTo(startX + sigColW * 2 + 15, sigLineY).lineTo(startX + pageWidth - 15, sigLineY).dash(2, { space: 2 }).stroke('#64748B').undash();

        doc.font('Helvetica').fontSize(7.5).fillColor('#000000');
        doc.text(formattedCreatedDate, startX, sigLineY - 12, { width: sigColW, align: 'center' });
        doc.text(eformRequest.requesterName, startX + sigColW, sigLineY - 12, { width: sigColW, align: 'center' });

        // ==========================================
        // 5. DISETUJUI KADEP & KADIV SECTION
        // ==========================================
        // Skipped for types that go straight to IT (Synology): with no manager
        // in the flow this block would print three empty signature boxes.
        const skipManagerApproval = eformRequest.formType === EFormType.SYNOLOGY_NAS;
        let approvalLineY = sigLineY + 12;

        const usePaperSlots = Boolean(footer?.paperApprovalSlots ?? eformRequest.approvalMode === 'PAPER_UPLOAD');
        if (usePaperSlots && !skipManagerApproval) {
          approvalLineY = drawPaperApprovalSlots(doc, eformRequest.formType, startX, sigLineY + 12, pageWidth);
        } else if (footer?.route !== undefined) {
          approvalLineY = drawFlowApprovals(doc, eformRequest, footer.route, startX, sigLineY + 12, pageWidth);
        } else if (!skipManagerApproval) {
          curY = sigLineY + 12;
          doc.font('Helvetica-Bold').fontSize(7.5).text('DISETUJUI KADEP & KADIV, MENGETAHUI (GM/DIRECTOR LEVEL)', startX, curY);

          curY += 10;
          doc.font('Helvetica').fontSize(7.5);
          doc.text('Menyetujui,', startX, curY, { width: sigColW, align: 'center' });
          doc.text('Menyetujui,', startX + sigColW, curY, { width: sigColW, align: 'center' });
          doc.text('Mengetahui,', startX + sigColW * 2, curY, { width: sigColW, align: 'center' });

          // Manager Approval Signature
          const managerSig = eformRequest.signatures?.find(s => s.signerRole === 'MANAGER' || s.signerRole === 'MANAGER_1');
          if (managerSig?.signatureData && managerSig.signatureData.startsWith('data:image')) {
            try {
              const base64Data = managerSig.signatureData.replace(/^data:image\/\w+;base64,/, '');
              const imgBuffer = Buffer.from(base64Data, 'base64');
              doc.image(imgBuffer, startX + (sigColW - 60) / 2, curY + 10, { fit: [60, 26], align: 'center', valign: 'center' });
            } catch (err) {
              this.logger.warn(`Failed rendering manager signature in eform ${eformRequest.id}: ${(err as Error).message}`);
            }
          }

          const approverName = managerSig?.signerName || eformRequest.currentApprover?.fullName || '-';
          approvalLineY = curY + 40;
          doc.text(`Nama    : ${managerSig ? approverName : ''}`, startX + 10, approvalLineY);
          doc.text(`Jabatan : ${managerSig ? 'Kepala Departemen' : ''}`, startX + 10, approvalLineY + 10);
          if (managerSig?.how === 'paper' && !managerSig.signatureData) {
            doc.font('Helvetica-Oblique').fontSize(6.5).fillColor('#334155')
              .text(`Ditandatangani manual (${formatDateId(managerSig.signedAt)})`, startX + 10, approvalLineY - 16, { width: sigColW - 20 });
            doc.font('Helvetica').fontSize(7.5).fillColor('#000000');
          }

          doc.text('Nama    :', startX + sigColW + 10, approvalLineY);
          doc.text('Jabatan :', startX + sigColW + 10, approvalLineY + 10);

          // A GM who approved in iDesk signs here like the manager; otherwise the column stays for the paper signature.
          const gmSig = eformRequest.signatures?.find(s => s.signerRole === 'GM');
          if (gmSig?.signatureData?.startsWith('data:image')) {
            try {
              const gmImage = Buffer.from(gmSig.signatureData.replace(/^data:image\/\w+;base64,/, ''), 'base64');
              doc.image(gmImage, startX + sigColW * 2 + (sigColW - 60) / 2, curY + 10, { fit: [60, 26], align: 'center', valign: 'center' });
            } catch (err) {
              this.logger.warn(`Failed rendering GM signature in eform ${eformRequest.id}: ${(err as Error).message}`);
            }
          }
          doc.text(`Nama    : ${gmSig ? gmSig.signerName : ''}`, startX + sigColW * 2 + 10, approvalLineY);
          doc.text(`Jabatan : ${gmSig ? 'General Manager' : ''}`, startX + sigColW * 2 + 10, approvalLineY + 10);
          if ((eformRequest.gmApprovedAt && !gmSig) || (gmSig?.how === 'paper' && !gmSig.signatureData)) {
            // The GM signs the printed form by hand; the signed copy is kept with the request.
            const gmPaperDate = gmSig?.signedAt || eformRequest.gmApprovedAt;
            doc.font('Helvetica-Oblique').fontSize(6.5).fillColor('#334155')
              .text(`Ditandatangani manual, berkas terlampir (${formatDateId(gmPaperDate)})`,
                startX + sigColW * 2 + 10, approvalLineY - 16, { width: sigColW - 20 });
            doc.font('Helvetica').fontSize(7.5).fillColor('#000000');
          }
        }

        // ==========================================
        // 6. DIISI OLEH ICT SECTION
        // ==========================================
        curY = approvalLineY + 24;
        doc.font('Helvetica-Bold').fontSize(8).text('DIISI OLEH ICT', startX, curY);

        curY += 10;
        const ictBoxH = 58;
        const ictColW = pageWidth / 2;

        // Left box (Akses Dibuat Pada)
        const boxLeftX = startX + 80;
        const boxLeftW = 160;
        doc.font('Helvetica').fontSize(7.5).text('Akses Dibuat Pada:', startX, curY + 2);
        doc.rect(boxLeftX, curY, boxLeftW, 13).lineWidth(0.6).stroke('#000000');
        if (isConfirmed) {
          doc.text(formatDateId(credential?.accessCreatedAt || eformRequest.resolvedAt), boxLeftX + 5, curY + 3);
        }

        doc.text('Nama:', startX, curY + 18);
        doc.rect(boxLeftX, curY + 16, boxLeftW, 13).lineWidth(0.6).stroke('#000000');
        if (isConfirmed) {
          doc.text(credential?.provisionedByName || 'Admin ICT', boxLeftX + 5, curY + 19);
        }

        doc.text('Tanda Tangan:', startX, curY + 34);
        doc.rect(boxLeftX, curY + 32, boxLeftW, 26).lineWidth(0.6).stroke('#000000');
        const ictSig = eformRequest.signatures?.find(s => s.signerRole === 'ICT' || s.signerRole === 'ICT_ADMIN');
        if (ictSig?.signatureData?.startsWith('data:image')) {
          try {
            const ictImage = Buffer.from(ictSig.signatureData.replace(/^data:image\/\w+;base64,/, ''), 'base64');
            doc.image(ictImage, boxLeftX + 10, curY + 34, { fit: [boxLeftW - 20, 22], align: 'center', valign: 'center' });
          } catch (err) {
            this.logger.warn(`Failed rendering ICT signature in eform ${eformRequest.id}: ${(err as Error).message}`);
            if (isConfirmed) {
              doc.font('Helvetica-Bold').fontSize(7).fillColor('#15803D')
                .text('[TERVERIFIKASI SISTEM ICT]', boxLeftX + 15, curY + 41);
            }
          }
        } else if (isConfirmed) {
          doc.font('Helvetica-Bold').fontSize(7).fillColor('#15803D')
            .text('[TERVERIFIKASI SISTEM ICT]', boxLeftX + 15, curY + 41);
          doc.font('Helvetica').fontSize(6).fillColor('#64748B')
            .text(formatDateId(eformRequest.resolvedAt), boxLeftX + 40, curY + 49);
        }

        // Right box (Akses Dihapus Pada)
        const rightStartX = startX + ictColW + 10;
        const boxRightX = rightStartX + 80;
        const boxRightW = 160;

        doc.fillColor('#000000').font('Helvetica').fontSize(7.5).text('Akses Dihapus Pada:', rightStartX, curY + 2);
        doc.rect(boxRightX, curY, boxRightW, 13).lineWidth(0.6).stroke('#000000');
        if (eformRequest.formData?.sampaiTanggal) {
          doc.text(formatDateId(eformRequest.formData?.sampaiTanggal), boxRightX + 5, curY + 3);
        }

        doc.text('Nama:', rightStartX, curY + 18);
        doc.rect(boxRightX, curY + 16, boxRightW, 13).lineWidth(0.6).stroke('#000000');

        doc.text('Tanda Tangan:', rightStartX, curY + 34);
        doc.rect(boxRightX, curY + 32, boxRightW, 26).lineWidth(0.6).stroke('#000000');

        bottom = curY + ictBoxH;
        if (scale < 1) doc.restore();

        if (footer && qrPng) {
          const qrX = startX + pageWidth - FOOTER_QR_SIZE;
          doc.image(qrPng, qrX, FOOTER_Y, { width: FOOTER_QR_SIZE, height: FOOTER_QR_SIZE });
          doc.font('Helvetica-Bold').fontSize(8).fillColor('#000000')
            .text(`v${footer.version}`, qrX - 60, FOOTER_Y + 8, { width: 54, align: 'right', lineBreak: false });
          doc.font('Helvetica').fontSize(6).fillColor('#64748B')
            .text(footer.qrText, qrX - 160, FOOTER_Y + 22, { width: 154, align: 'right', lineBreak: false });
        }

        doc.end();
      } catch (error) {
        reject(error);
      }
    });
  }
}
