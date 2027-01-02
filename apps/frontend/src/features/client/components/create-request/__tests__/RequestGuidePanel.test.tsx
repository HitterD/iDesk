import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RequestGuidePanel } from '../RequestGuidePanel';
import { REQUEST_GUIDES } from '../requestGuideConfig';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

describe('RequestGuidePanel', () => {
    it('shows the steps and rules of the given kind', () => {
        render(<RequestGuidePanel kind="VPN" userId="u-1" />);
        expect(screen.getByText('Alur & ketentuan · VPN')).toBeTruthy();
        expect(screen.getByText('Unduh PDF atau cetak')).toBeTruthy();
        expect(screen.getByText('VPN tidak bisa permanen.')).toBeTruthy();
        expect(screen.getByText(/maksimal 3 file, masing-masing 10 MB/)).toBeTruthy();
    });

    it('VPN differs from a permanent kind and from NAS', () => {
        expect(REQUEST_GUIDES.VPN.terms).toContain('Maksimal 12 bulan. Bisa diperpanjang nanti.');
        expect(REQUEST_GUIDES.WEBSITE.terms).toContain('Boleh permanen.');
        expect(REQUEST_GUIDES.WEBSITE.terms).not.toContain('VPN tidak bisa permanen.');
        expect(REQUEST_GUIDES.SYNOLOGY_NAS.steps).toHaveLength(4);
        expect(REQUEST_GUIDES.VPN.steps).toHaveLength(5);
        expect(REQUEST_GUIDES.VPN.steps[2].label).toContain('GM');
        expect(REQUEST_GUIDES.NETWORK.steps[2].label).toContain('atasan tidak langsung');
        expect(REQUEST_GUIDES.FLASHDISK.terms.join(' ')).toContain('+1 hari atau +1 minggu');
    });

    it('renders the Hardware guide', () => {
        render(<RequestGuidePanel kind="HARDWARE" userId="u-1" />);
        expect(screen.getByText('Alur & ketentuan · Hardware')).toBeTruthy();
        expect(screen.getByText('Review ICT')).toBeTruthy();
        expect(REQUEST_GUIDES.HARDWARE.terms.join(' ')).toMatch(/konfirmasi pemohon/i);
    });

    it('says that changed answers need a new signed form', () => {
        expect(REQUEST_GUIDES.VPN.terms.join(' ')).toMatch(/ditandatangani dan diupload ulang/i);
    });

    it('aria-controls always points at a mounted node, also when collapsed', () => {
        localStorage.setItem('req-guide-open:u-1', 'false');
        render(<RequestGuidePanel kind="VPN" userId="u-1" />);
        const toggle = screen.getByRole('button', { name: /Tampilkan/ });
        const target = document.getElementById(toggle.getAttribute('aria-controls')!);
        expect(target).not.toBeNull();
        expect(target!.hidden).toBe(true);
        fireEvent.click(toggle);
        expect(document.getElementById(toggle.getAttribute('aria-controls')!)!.hidden).toBe(false);
    });

    it('collapses to a summary and remembers it per user', () => {
        const first = render(<RequestGuidePanel kind="VPN" userId="u-1" />);
        fireEvent.click(screen.getByRole('button', { name: /Ciutkan/ }));
        expect(screen.queryByText('Cetak form')).toBeNull();
        expect(screen.getByText(/5 langkah/)).toBeTruthy();
        first.unmount();
        render(<RequestGuidePanel kind="WEBSITE" userId="u-1" />);
        expect(screen.queryByText('Cetak form')).toBeNull();
        cleanup();
        render(<RequestGuidePanel kind="VPN" userId="u-2" />);
        expect(screen.getByText('Unduh PDF atau cetak')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: /Ciutkan/ }));
        fireEvent.click(screen.getByRole('button', { name: /Tampilkan/ }));
        expect(screen.getByText('Unduh PDF atau cetak')).toBeTruthy();
    });

    it('shows digital signing first and cetak second for VPN 2027', () => {
        render(<RequestGuidePanel kind="VPN" userId="u-1" signerPolicy="STANDARD" signerRuleVersion="VPN_2027" />);
        expect(screen.getByText('Unduh PDF atau cetak')).toBeTruthy();
        expect(screen.getByText('Pemohon, Kadep atau Kadiv, dan GM')).toBeTruthy();
        const digital = screen.getByText('TTD digital, tanpa cetak');
        const cetak = screen.getByText('Cetak dan TTD basah');
        expect(digital.compareDocumentPosition(cetak) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('uses Tidak wajib instead of Opsional for OPTIONAL and GM_ONLY guides', () => {
        render(<RequestGuidePanel kind="VPN" userId="u-1" signerPolicy="OPTIONAL" signerRuleVersion="VPN_2027" />);
        expect(screen.queryByText(/opsional/i)).toBeNull();
        expect(screen.queryByText(/Kadep atau Kadiv dan GM/i)).toBeNull();
        expect(screen.getAllByText(/tidak wajib/i).length).toBeGreaterThan(0);
    });

    it('for GM_ONLY VPN_2027 (Manager/Kadep/Kadiv), methods tell requester to forward only to GM', () => {
        render(<RequestGuidePanel kind="VPN" userId="u-1" signerPolicy="GM_ONLY" signerRuleVersion="VPN_2027" />);
        expect(screen.getAllByText(/teruskan ke GM\./i).length).toBe(2);
        expect(screen.queryByText(/teruskan ke Kadep atau Kadiv dan GM/i)).toBeNull();
    });
});
