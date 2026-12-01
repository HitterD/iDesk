import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignaturePad } from '../SignaturePad';

describe('SignaturePad (Bug 6 resize & pointer handling)', () => {
    let ctxMock: Record<string, unknown>;

    beforeEach(() => {
        ctxMock = {
            lineWidth: 2,
            lineCap: 'round',
            lineJoin: 'round',
            strokeStyle: '#1e293b',
            beginPath: vi.fn(),
            moveTo: vi.fn(),
            lineTo: vi.fn(),
            stroke: vi.fn(),
            clearRect: vi.fn(),
        };
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctxMock as unknown as CanvasRenderingContext2D);
        vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,DRAWN');
    });

    afterEach(() => {
        cleanup();
        vi.restoreAllMocks();
    });

    it('supports drawing via pointer/mouse and resets lock state if container width resizes (Bug 6)', () => {
        const onSave = vi.fn();
        const onClear = vi.fn();
        const { container } = render(<SignaturePad signerName="Hendra" onSave={onSave} onClear={onClear} />);

        const canvas = container.querySelector('canvas')!;
        const wrapper = canvas.parentElement!;
        let width = 500;
        Object.defineProperty(wrapper, 'clientWidth', { configurable: true, get: () => width });
        fireEvent(window, new Event('resize'));

        // Draw a stroke and lock
        fireEvent.pointerDown(canvas, { clientX: 20, clientY: 30, pointerId: 1 });
        fireEvent.pointerMove(canvas, { clientX: 80, clientY: 60, pointerId: 1 });
        fireEvent.pointerUp(canvas, { pointerId: 1 });

        const saveBtn = screen.getByRole('button', { name: /Simpan & kunci/ });
        expect(saveBtn).toBeEnabled();
        fireEvent.click(saveBtn);
        expect(onSave).toHaveBeenCalledWith('data:image/png;base64,DRAWN');
        expect(screen.getByText('Terkunci')).toBeInTheDocument();

        // Simulate responsive resize wiping canvas bitmap: pad must reset lock/signature state instead of staying "Terkunci"
        width = 340;
        fireEvent(window, new Event('resize'));

        expect(screen.queryByText('Terkunci')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Simpan & kunci/ })).toBeDisabled();
        expect(onClear).toHaveBeenCalled();
    });
});
