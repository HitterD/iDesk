import React, { useState } from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InspectorDrawer, InspectorStrip, type InspectorSectionKey } from '../InspectorRailStrip';
import { SidebarCard } from '../SidebarCard';
import { ProgressCard } from '../../request-flow/ProgressCard';
import { AccessCard } from '../../request-flow/AccessCard';
import { DocumentMini } from '../../request-flow/DocumentPane';
import type { RequestFlowView } from '../../request-flow/flowTypes';
import { useInspectorDrawerState } from '../../../hooks/useTicketViewport';

describe('useInspectorDrawerState & InspectorRailStrip', () => {
    beforeEach(() => {
        localStorage.clear();
    });
    afterEach(cleanup);

    it('defaults to closed and persists open/closed status per user in localStorage', () => {
        const { result, rerender, unmount } = renderHook(
            ({ userId }) => useInspectorDrawerState(userId),
            { initialProps: { userId: 'user-a' } },
        );
        expect(result.current.isDrawerOpen).toBe(false);

        act(() => result.current.toggleDrawer());
        expect(result.current.isDrawerOpen).toBe(true);
        expect(localStorage.getItem('idesk:inspector-drawer:user-a')).toBe('open');

        // Switching to another user loads their own preference (defaults to closed).
        rerender({ userId: 'user-b' });
        expect(result.current.isDrawerOpen).toBe(false);

        act(() => result.current.setDrawerOpen(true));
        expect(localStorage.getItem('idesk:inspector-drawer:user-b')).toBe('open');

        act(() => result.current.setDrawerOpen(false));
        expect(localStorage.getItem('idesk:inspector-drawer:user-b')).toBe('closed');

        // Remounting user-a restores their saved 'open' state from localStorage.
        unmount();
        const remounted = renderHook(() => useInspectorDrawerState('user-a'));
        expect(remounted.result.current.isDrawerOpen).toBe(true);
    });

    it('renders request strip items (Progres, Akses/Barang, Dokumen) and opens/closes the overlay drawer', () => {
        const onSelect = vi.fn();
        const onClose = vi.fn();
        const { rerender } = render(
            <div>
                <InspectorStrip
                    isRequestTicket
                    requestKind="EFORM"
                    isOpen={false}
                    activeSection={null}
                    onSelectSection={onSelect}
                />
                <InspectorDrawer isOpen={false} activeSection={null} onClose={onClose}>
                    <div>Isi panel</div>
                </InspectorDrawer>
            </div>,
        );

        expect(screen.getByRole('button', { name: 'Progres' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Akses' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Dokumen' })).toBeInTheDocument();
        expect(screen.queryByTestId('inspector-drawer')).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Akses' }));
        expect(onSelect).toHaveBeenCalledWith('data');

        rerender(
            <div>
                <InspectorStrip
                    isRequestTicket
                    requestKind="HARDWARE"
                    isOpen
                    activeSection="data"
                    onSelectSection={onSelect}
                />
                <InspectorDrawer isOpen activeSection="data" onClose={onClose}>
                    <section aria-label="Barang">Barang diminta</section>
                </InspectorDrawer>
            </div>,
        );

        expect(screen.getByRole('button', { name: 'Barang' })).toHaveClass('is-on');
        expect(screen.getByTestId('inspector-drawer')).toBeInTheDocument();
        expect(screen.getByText('Barang diminta')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Tutup info tiket' }));
        expect(onClose).toHaveBeenCalledTimes(1);

        fireEvent.keyDown(window, { key: 'Escape' });
        expect(onClose).toHaveBeenCalledTimes(2);
    });

    it('renders Properti and Pelapor on the strip for ordinary tickets', () => {
        render(
            <InspectorStrip
                isRequestTicket={false}
                isOpen={false}
                activeSection={null}
                onSelectSection={vi.fn()}
            />,
        );
        expect(screen.getByRole('button', { name: 'Properti' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Pelapor' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Dokumen' })).not.toBeInTheDocument();
    });

    it('scrolls to stable DOM targets for all three request icons (Progres, Akses, Dokumen) and ordinary cards', () => {
        const scrolledSections: Array<string | null> = [];
        const scrollSpy = vi.fn(function (this: HTMLElement) {
            scrolledSections.push(this.getAttribute('data-inspector-section'));
        });
        const origScrollIntoView = HTMLElement.prototype.scrollIntoView;
        HTMLElement.prototype.scrollIntoView = scrollSpy;

        try {
            const view: RequestFlowView = {
                kind: 'EFORM',
                phase: 'upload',
                phaseLabel: 'Menunggu form ber-TTD',
                route: 'NONE',
                managerId: null,
                gmId: null,
                hardwareSource: null,
                returnedReason: null,
                rescheduleCount: 0,
                documentVersion: 1,
                revisions: [{ version: 1, kind: 'GEN', label: 'Form dibuat', actorName: 'Pemohon', createdAt: '2026-12-05T02:00:00Z' }],
                viewerRoleInFlow: 'REQUESTER',
                eform: {
                    formType: 'VPN',
                    documentNumber: 'F/ICT/04/0026',
                    startDate: '2027-01-01',
                    endDate: '2027-12-31',
                    approvalMode: 'PAPER_UPLOAD',
                    signedUploads: [],
                    fields: { alasan: 'Kerja remote' },
                    hasCredentials: false,
                    requiresGm: false,
                },
            };

            const RequestHarness = () => {
                const [section, setSection] = React.useState<InspectorSectionKey | null>(null);
                const [open, setOpen] = React.useState(false);
                return (
                    <div>
                        <InspectorStrip
                            isRequestTicket
                            requestKind="EFORM"
                            isOpen={open}
                            activeSection={section}
                            onSelectSection={(next) => { setSection(next); setOpen(true); }}
                        />
                        <InspectorDrawer isOpen={open} activeSection={section} onClose={() => setOpen(false)}>
                            <ProgressCard view={view} />
                            <AccessCard eform={view.eform!} />
                            <DocumentMini revisions={view.revisions} onOpen={vi.fn()} />
                        </InspectorDrawer>
                    </div>
                );
            };

            const { unmount } = render(<RequestHarness />);
            fireEvent.click(screen.getByRole('button', { name: 'Dokumen' }));
            expect(screen.getByRole('region', { name: 'Dokumen ringkas' })).toBeInTheDocument();
            fireEvent.click(screen.getByRole('button', { name: 'Akses' }));
            fireEvent.click(screen.getByRole('button', { name: 'Progres' }));
            expect(scrolledSections).toEqual(['doc', 'data', 'prog']);
            unmount();

            scrolledSections.length = 0;
            const OrdinaryHarness = () => {
                const [section, setSection] = React.useState<InspectorSectionKey | null>(null);
                const [open, setOpen] = React.useState(false);
                return (
                    <div>
                        <InspectorStrip
                            isRequestTicket={false}
                            isOpen={open}
                            activeSection={section}
                            onSelectSection={(next) => { setSection(next); setOpen(true); }}
                        />
                        <InspectorDrawer isOpen={open} activeSection={section} onClose={() => setOpen(false)}>
                            <SidebarCard title="Pemohon" sectionId="data">Pemohon</SidebarCard>
                            <SidebarCard title="Properti" sectionId="prog">Properti</SidebarCard>
                        </InspectorDrawer>
                    </div>
                );
            };
            render(<OrdinaryHarness />);
            fireEvent.click(screen.getByRole('button', { name: 'Pelapor' }));
            fireEvent.click(screen.getByRole('button', { name: 'Properti' }));
            expect(scrolledSections).toEqual(['data', 'prog']);
        } finally {
            HTMLElement.prototype.scrollIntoView = origScrollIntoView;
        }
    });
});
