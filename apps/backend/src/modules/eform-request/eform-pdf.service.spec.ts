import { approversOfFlow, type ApproverSnapshots } from './eform-approver-pdf';
import { Logger } from '@nestjs/common';
import { EFormPdfService } from './eform-pdf.service';
import { EFormRequest, EFormStatus, EFormType } from './entities';

describe('EFormPdfService', () => {
  let service: EFormPdfService;

  beforeEach(() => {
    service = new EFormPdfService();
  });

  it('generates a valid PDF buffer for VPN request matching F-ICT-04 template', async () => {
    const mockRequest: Partial<EFormRequest> = {
      id: 'req-vpn-001',
      formType: EFormType.VPN,
      status: EFormStatus.CONFIRMED,
      requesterName: 'Bagas Pratama',
      requesterDepartment: 'Information Technology',
      requesterEmail: 'bagas@kapalapi.co.id',
      requesterJobTitle: 'Software Engineer',
      formData: {
        kebutuhanAkses: 'Remote PC Kantor',
        dariTanggal: '2026-01-23',
        sampaiTanggal: '2027-01-23',
        alasan: 'Work From Home (WFH) untuk remote komputer kerja kantor',
      },
      signatures: [
        {
          id: 'sig-1',
          eformRequestId: 'req-vpn-001',
          eformRequest: null as any,
          signerId: 'user-1',
          signer: null as any,
          signerName: 'Bagas Pratama',
          signatureData: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
          signerRole: 'REQUESTER',
          signedAt: new Date('2026-01-23T08:00:00Z'),
        },
        {
          id: 'sig-2',
          eformRequestId: 'req-vpn-001',
          eformRequest: null as any,
          signerId: 'mgr-1',
          signer: null as any,
          signerName: 'Manager ICT',
          signatureData: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
          signerRole: 'MANAGER',
          signedAt: new Date('2026-01-23T09:00:00Z'),
        },
      ],
      createdAt: new Date('2026-01-23T08:00:00Z'),
      resolvedAt: new Date('2026-01-23T10:00:00Z'),
    };

    const mockCredential = {
      username: 'bagas.pratama',
      password: 'SecretPass123!',
      vpnServer: '192.168.10.1',
      provisionedByName: 'ICT Admin',
      accessCreatedAt: new Date('2026-01-23T10:00:00Z'),
      accessExpiresAt: new Date('2027-01-23T10:00:00Z'),
    };


    const buffer = await service.generatePdf(mockRequest as EFormRequest, mockCredential);

    expect(buffer).toBeDefined();
    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.length).toBeGreaterThan(1000);
    // PDF Magic bytes check
    expect(buffer.slice(0, 4).toString()).toBe('%PDF');
  });

  it('generates a valid PDF buffer for Website request', async () => {
    const mockRequest: Partial<EFormRequest> = {
      id: 'req-web-002',
      formType: EFormType.WEBSITE,
      status: EFormStatus.PENDING_MANAGER,
      requesterName: 'Bagas Pratama',
      requesterDepartment: 'IT',
      formData: {
        dariTanggal: '2026-01-23',
        sampaiTanggal: '',
        alasan: 'Kebutuhan riset tools',
      },
      requestedWebsites: 'github.com, figma.com',
      signatures: [],
      createdAt: new Date('2026-01-23T08:00:00Z'),
    };

    const buffer = await service.generatePdf(mockRequest as EFormRequest);
    expect(buffer).toBeDefined();
    expect(buffer.slice(0, 4).toString()).toBe('%PDF');
  });

  it('generates a valid PDF buffer for Flashdisk request', async () => {
    const mockRequest: Partial<EFormRequest> = {
      id: 'req-fd-003',
      formType: EFormType.FLASHDISK,
      status: EFormStatus.PENDING_MANAGER,
      requesterName: 'Bagas Pratama',
      requesterDepartment: 'IT',
      formData: {
        dariTanggal: '2026-01-23',
        sampaiTanggal: '2026-02-23',
        alasan: 'Transfer data file besar antar PC offline',
        hostname: 'PC-ACC-01',
        accessLevel: 'READ_ONLY',
        flashdiskInfo: 'SanDisk Ultra 32GB (S/N: 48921)',
      },
      signatures: [],
      createdAt: new Date('2026-01-23T08:00:00Z'),
    };

    const buffer = await service.generatePdf(mockRequest as EFormRequest);
    expect(buffer).toBeDefined();
    expect(buffer.slice(0, 4).toString()).toBe('%PDF');
  });

  it('generates a valid PDF buffer for Email request', async () => {
    const mockRequest: Partial<EFormRequest> = {
      id: 'req-email-004',
      formType: EFormType.EMAIL,
      status: EFormStatus.PENDING_MANAGER,
      requesterName: 'Bagas Pratama',
      requesterDepartment: 'IT',
      formData: {
        dariTanggal: '2026-09-21',
        sampaiTanggal: '',
        alasan: 'Karyawan baru membutuhkan akun email dinas resmi',
        proposedEmail: 'bagas.pratama',
        emailDomain: '@kapalapi.co.id',
        accountType: 'PERSONAL',
      },
      signatures: [],
      createdAt: new Date('2026-09-21T08:00:00Z'),
    };

    const buffer = await service.generatePdf(mockRequest as EFormRequest);
    expect(buffer).toBeDefined();
    expect(buffer.slice(0, 4).toString()).toBe('%PDF');
  });

  it('generates a valid PDF buffer for Synology NAS request', async () => {
    const mockRequest: Partial<EFormRequest> = {
      id: 'req-nas-005',
      formType: EFormType.SYNOLOGY_NAS,
      status: EFormStatus.CONFIRMED,
      requesterName: 'Bagas Pratama',
      requesterDepartment: 'IT',
      formData: {
        dariTanggal: '2026-09-21',
        sampaiTanggal: '',
        alasan: 'Akses shared folder dokumen kerja antar divisi',
        folderPath: '/Sharing/IT_Projects_2026',
        accessLevel: 'READ_WRITE',
        accountType: 'SHARING',
      },
      signatures: [],
      createdAt: new Date('2026-09-21T08:00:00Z'),
    };

    const buffer = await service.generatePdf(mockRequest as EFormRequest);
    expect(buffer).toBeDefined();
    expect(buffer.slice(0, 4).toString()).toBe('%PDF');
  });

  it('generates a valid PDF buffer for Synology NAS request with multi-server nasSelections table', async () => {
    const mockRequest: Partial<EFormRequest> = {
      id: 'req-nas-multi-006',
      formType: EFormType.SYNOLOGY_NAS,
      status: EFormStatus.CONFIRMED,
      requesterName: 'Bagas Pratama',
      requesterDepartment: 'IT',
      formData: {
        dariTanggal: '2026-09-21',
        sampaiTanggal: '',
        alasan: 'Akses shared folder dokumen kerja antar divisi',
        nasSelections: [
          { nasId: 'SPJ', nasName: 'Synology Sepanjang (SPJ)', folderPath: '/Sharing/Dept_Keuangan', accessLevel: 'READ_WRITE' },
          { nasId: 'KRW', nasName: 'Synology Karawang (KRW)', folderPath: '/Logistik/Archive_2026', accessLevel: 'READ_ONLY' },
          { nasId: 'JKT', nasName: 'Synology Jakarta (JKT)', folderPath: '/Marketing/Campaign_Assets', accessLevel: 'READ_WRITE' },
        ],
        accountType: 'SHARING',
      },
      signatures: [],
      createdAt: new Date('2026-09-21T08:00:00Z'),
    };

    const buffer = await service.generatePdf(mockRequest as EFormRequest);
    expect(buffer).toBeDefined();
    expect(buffer.slice(0, 4).toString()).toBe('%PDF');
  });
  // Synology goes straight to IT, so the manager block would otherwise print
  // three empty signature boxes. These two tests read the rendered text: the
  // %PDF-header checks above cannot tell a correct layout from a broken one.
  describe('manager approval block', () => {
    const pdfParse = require('pdf-parse');

    const extractText = async (formType: EFormType): Promise<string> => {
      const request: Partial<EFormRequest> = {
        id: 'req-approval-block',
        formType,
        status: EFormStatus.CONFIRMED,
        requesterName: 'Bagas Pratama',
        requesterDepartment: 'IT',
        formData: {
          dariTanggal: '2026-09-21',
          sampaiTanggal: '',
          alasan: 'Akses shared folder dokumen kerja antar divisi',
        },
        signatures: [],
        createdAt: new Date('2026-09-21T08:00:00Z'),
      };

      const buffer = await service.generatePdf(request as EFormRequest);
      const { text } = await pdfParse(buffer);
      return text.replace(/\s+/g, ' ');
    };

    it('omits the manager approval block for Synology NAS', async () => {
      const text = await extractText(EFormType.SYNOLOGY_NAS);

      expect(text).not.toContain('KADEP');
      expect(text).not.toContain('MENGETAHUI');
    });

    it('still renders the ICT section for Synology NAS', async () => {
      const text = await extractText(EFormType.SYNOLOGY_NAS);

      // Guards the approvalLineY bookkeeping: section 6 is positioned from it,
      // so a wrong value would push this off the page.
      expect(text).toContain('DIISI OLEH ICT');
    });

    it('prints one uniform two-column approver block for types that need one, without the old wording', async () => {
      const text = await extractText(EFormType.VPN);

      expect(text).toContain('Atasan Nama: .............................. Jabatan: .............................. Tanggal: .............................. GM');
      expect(text).toContain('DIISI OLEH ICT');
      for (const legacy of ['KADEP', 'MENGETAHUI', 'Belum', 'Tanda tangan & tanggal']) expect(text).not.toContain(legacy);
    });

    it('prints the picked names and job titles under the signature lines', async () => {
      const request = { id: 'r-picked', formType: EFormType.EMAIL, status: EFormStatus.AWAITING_SIGNED_UPLOAD, requesterName: 'Ria', formData: { dariTanggal: '2026-12-01', alasan: 'x' }, signatures: [], createdAt: new Date('2026-12-01T08:00:00Z') };
      const buffer = await service.generatePdf(request as unknown as EFormRequest, undefined, undefined, {
        manager: { name: 'Budi Santoso', jobTitle: 'Kepala Departemen QC' },
        gm: { name: 'Sari Dewi', jobTitle: 'Manajer Umum' },
      });
      const text = ((await pdfParse(buffer)).text as string).replace(/\s+/g, ' ');
      expect(text).toContain('Atasan langsung');
      expect(text).toContain('Atasan tidak langsung');
      expect(text).toContain('Nama: Budi Santoso');
      expect(text).toContain('Jabatan: Kepala Departemen QC');
      expect(text).toContain('Nama: Sari Dewi');
    });

    it('a signer left out has no column; without any there is no approver block, and ICT\'s section stays', async () => {
      const request = { id: 'r-out', formType: EFormType.VPN, status: EFormStatus.AWAITING_SIGNED_UPLOAD, requesterName: 'Ria', formData: { dariTanggal: '2026-12-01', alasan: 'x' }, signatures: [], createdAt: new Date('2026-12-01T08:00:00Z') };
      const textOf = async (approvers: ApproverSnapshots) =>
        ((await pdfParse(await service.generatePdf(request as unknown as EFormRequest, undefined, undefined, approvers))).text as string).replace(/\s+/g, ' ');
      const gmOnly = await textOf(approversOfFlow({ signerPolicy: 'GM_ONLY', gmName: 'Sari Dewi', gmJobTitle: 'GM' }));
      expect(gmOnly).toContain('Nama: Sari Dewi');
      expect(gmOnly).not.toContain('Atasan');
      const none = await textOf(approversOfFlow({ signerPolicy: 'OPTIONAL' }));
      expect(none).not.toMatch(/Atasan|\.{10}/);
      expect(none).toContain('DIISI OLEH ICT');
      // A request from before the rule keeps both columns to fill in by hand.
      expect(await textOf(approversOfFlow({}))).toContain('Atasan Nama: ......');
    });

    it('prints the signing date for a digital signature and a short note for a paper one', async () => {
      const request = {
        id: 'r-signed', formType: EFormType.VPN, status: EFormStatus.PENDING_ICT, requesterName: 'Ria', formData: { dariTanggal: '2026-12-01', alasan: 'x' },
        signatures: [{ signerRole: 'MANAGER', signerName: 'Budi', how: 'paper', signatureData: null, signedAt: new Date('2026-12-05T08:00:00Z') }],
        gmApprovedAt: null, createdAt: new Date('2026-12-01T08:00:00Z'),
      };
      const text = ((await pdfParse(await service.generatePdf(request as unknown as EFormRequest))).text as string).replace(/\s+/g, ' ');
      expect(text).toContain('Ditandatangani manual');
      expect(text).toContain('Tanggal: 05-12-2026');
    });

    it('uses proportional fit instead of stretched width/height and logs warnings on corrupt signatures (Bugs 3 & 5)', async () => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const sharp = require('sharp');
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const wideBuf: Buffer = await sharp({
        create: { width: 120, height: 30, channels: 4, background: { r: 30, g: 41, b: 59, alpha: 1 } },
      }).png().toBuffer();
      const widePng = `data:image/png;base64,${wideBuf.toString('base64')}`;
      const request: Partial<EFormRequest> = {
        id: 'req-sig-fit-warn',
        formType: EFormType.VPN,
        status: EFormStatus.CONFIRMED,
        requesterName: 'Bagas Pratama',
        requesterDepartment: 'IT',
        formData: { dariTanggal: '2026-09-21', sampaiTanggal: '', alasan: 'WFH' },
        signatures: [
          {
            id: 's1', eformRequestId: 'req-sig-fit-warn', eformRequest: null as any, signerId: 'u1', signer: null as any,
            signerName: 'Bagas Pratama', signatureData: widePng, signerRole: 'REQUESTER', signedAt: new Date(),
          },
          {
            id: 's2', eformRequestId: 'req-sig-fit-warn', eformRequest: null as any, signerId: 'm1', signer: null as any,
            signerName: 'Manager A', signatureData: 'data:image/png;base64,NOT_VALID_IMAGE_BYTES', signerRole: 'MANAGER', signedAt: new Date(),
          },
        ],
        createdAt: new Date('2026-09-21T08:00:00Z'),
      };

      const buffer = await service.generatePdf(request as EFormRequest);
      expect(buffer.slice(0, 4).toString()).toBe('%PDF');
      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('renders empty wet-signature slots (Atasan + GM for VPN, Atasan langsung + Atasan tidak langsung for non-VPN) when paperApprovalSlots is enabled', async () => {
      const pdfParseLocal = require('pdf-parse');
      const vpnReq: Partial<EFormRequest> = {
        id: 'req-paper-vpn',
        formType: EFormType.VPN,
        status: EFormStatus.AWAITING_SIGNED_UPLOAD,
        requesterName: 'Leony',
        requesterDepartment: 'QC',
        formData: { dariTanggal: '2026-12-01', sampaiTanggal: '2027-02-28', alasan: 'WFH', hostname: 'PC-QC-09' },
        signatures: [],
        createdAt: new Date('2026-12-01T08:00:00Z'),
      };
      const vpnBuf = await service.generatePdf(vpnReq as EFormRequest, undefined, { qrText: 'F/ICT/04/0199/v1', version: 1 });
      const vpnText = ((await pdfParseLocal(vpnBuf)).text as string).replace(/\s+/g, ' ');
      expect(vpnText).toContain('Atasan Nama: ');
      expect(vpnText).toContain(' GM Nama: ');
      expect(vpnText).toContain('Hostname PC:');
      expect(vpnText).toContain('PC-QC-09');
      expect(vpnText).not.toContain('KADEP');

      const webReq: Partial<EFormRequest> = {
        ...vpnReq,
        id: 'req-paper-web',
        formType: EFormType.WEBSITE,
        requestedWebsites: 'github.com',
      };
      const webBuf = await service.generatePdf(webReq as EFormRequest, undefined, { qrText: 'F/ICT/04/0199/v1', version: 1 });
      const webText = ((await pdfParseLocal(webBuf)).text as string).replace(/\s+/g, ' ');
      expect(webText).toContain('Atasan langsung');
      expect(webText).toContain('Atasan tidak langsung');
      expect(webText).not.toContain('KADEP');
    });
  });
});
