import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { BentoLoginPage } from '../BentoLoginPage';

describe('BentoLoginPage smoke', () => {
  it('renders the sign-in form fields and submit button', () => {
    render(
      <MemoryRouter>
        <BentoLoginPage />
      </MemoryRouter>
    );
    expect(screen.getByPlaceholderText(/nik atau email/i)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/masukkan password/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^masuk$/i })).toBeInTheDocument();
  });

  it.each([
    ['disabled', 'Akun Anda dinonaktifkan'],
    ['replaced', 'Akun ini login di perangkat lain'],
    ['expired', 'Sesi berakhir'],
  ])('tells the user why they were signed out (reason=%s)', (reason, title) => {
    render(
      <MemoryRouter initialEntries={[`/login?reason=${reason}`]}>
        <BentoLoginPage />
      </MemoryRouter>
    );
    expect(screen.getByText(title)).toBeInTheDocument();
  });

  it('renders only the first two background slides, as compressed WebP', () => {
    const { container } = render(
      <MemoryRouter>
        <BentoLoginPage />
      </MemoryRouter>
    );
    const slides = Array.from(container.querySelectorAll<HTMLImageElement>('img[src^="/login-plants/"]'));
    expect(slides.map((img) => img.getAttribute('src'))).toEqual([
      '/login-plants/sidoarjo-plant.webp',
      '/login-plants/sukodono-plant.webp',
    ]);
  });
});

describe('BentoLoginPage Christmas theme (1–31 Dec)', () => {
    const stubCanvas = () => {
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
        vi.stubGlobal('requestAnimationFrame', vi.fn());
        vi.stubGlobal('cancelAnimationFrame', vi.fn());
    };
    afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

    const renderLogin = () => render(<MemoryRouter><BentoLoginPage /></MemoryRouter>);

    it('greets with "Selamat Natal & Tahun Baru" and adds ornaments, sprig, sleigh, drift and snow in December', () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(2026, 11, 10, 8, 12));
        stubCanvas();
        const { container } = renderLogin();
        expect(screen.getByText('Selamat Natal & Tahun Baru')).toBeInTheDocument();
        expect(container.querySelectorAll('.xm-hang-wrap')).toHaveLength(2);
        expect(container.querySelector('.auth-card .xm-sprig.is-big')).not.toBeNull();
        expect(container.querySelector('.xm-santa.is-login')).not.toBeNull();
        expect(container.querySelector('.xm-drift')).not.toBeNull();
        expect(screen.getByTestId('xmas-snow')).toBeInTheDocument();
        // No theme toggle for the season and no Esc hint anywhere.
        expect(screen.queryByText(/esc/i)).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /natal|christmas|salju/i })).not.toBeInTheDocument();
        // The sign-in form is untouched.
        expect(screen.getByRole('button', { name: /^masuk$/i })).toBeInTheDocument();
    });

    it('is the ordinary login page on 1 January', () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(2027, 0, 1, 0, 0, 0));
        const { container } = renderLogin();
        expect(screen.queryByText('Selamat Natal & Tahun Baru')).not.toBeInTheDocument();
        expect(container.querySelector('.xm-hang-wrap, .xm-sprig, .xm-santa, .xm-drift, .xm-snow')).toBeNull();
    });
});
