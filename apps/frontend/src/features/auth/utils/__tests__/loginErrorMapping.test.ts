import { describe, it, expect } from 'vitest';
import { getErrorFromResponse } from '../loginErrorMapping';

type LoginErrorBody = { message?: string | string[]; errorCode?: string };

const makeAxiosErr = (status: number | undefined, data: LoginErrorBody = {}) => ({
  isAxiosError: true,
  response: status ? { status, data } : undefined,
  message: 'mocked',
});

describe('getErrorFromResponse', () => {
  it('reports a connection problem when there is no response', () => {
    const result = getErrorFromResponse(makeAxiosErr(undefined), 0);
    expect(result.message).toBe('Tidak dapat terhubung ke server');
    expect(result.type).toBe('error');
  });

  it('answers USER_NOT_FOUND and WRONG_PASSWORD the same way (no account enumeration)', () => {
    const notFound = getErrorFromResponse(makeAxiosErr(401, { errorCode: 'USER_NOT_FOUND' }), 0);
    const wrong = getErrorFromResponse(makeAxiosErr(401, { errorCode: 'WRONG_PASSWORD' }), 2);
    expect(notFound.message).toBe('Email/NIK atau password salah');
    expect(wrong.message).toBe(notFound.message);
    expect(wrong.details).toBe(notFound.details);
  });

  it('maps ACCOUNT_LOCKED', () => {
    const result = getErrorFromResponse(makeAxiosErr(429, { errorCode: 'ACCOUNT_LOCKED' }), 0);
    expect(result).toMatchObject({ type: 'warning', message: 'Akun dikunci sementara', errorCode: 'ACCOUNT_LOCKED' });
  });

  it('explains iPop lockout and tells the user to wait or contact ICT', () => {
    const result = getErrorFromResponse(makeAxiosErr(401, { errorCode: 'IPOP_LOCKED' }), 0);
    expect(result).toMatchObject({ type: 'warning', message: expect.stringContaining('iPop'), details: expect.stringMatching(/15 menit.*ICT/), errorCode: 'IPOP_LOCKED' });
  });

  it('maps ACCOUNT_DISABLED', () => {
    const result = getErrorFromResponse(makeAxiosErr(401, { errorCode: 'ACCOUNT_DISABLED' }), 0);
    expect(result.message).toBe('Akun dinonaktifkan');
  });

  it('maps 423 status', () => {
    const result = getErrorFromResponse(makeAxiosErr(423, { message: 'Locked' }), 0);
    expect(result).toEqual({ type: 'warning', message: 'Akun dikunci sementara', details: 'Terlalu banyak percobaan. Tunggu 15 menit.' });
  });

  it('maps 429 status', () => {
    const result = getErrorFromResponse(makeAxiosErr(429, {}), 0);
    expect(result).toEqual({ type: 'warning', message: 'Terlalu banyak percobaan', details: 'Tunggu 60 detik.' });
  });

  it.each([500, 502, 503])('maps %i status', (status) => {
    expect(getErrorFromResponse(makeAxiosErr(status, {}), 0).message).toBe('Server tidak tersedia');
  });

  it('maps 400 with array message', () => {
    const result = getErrorFromResponse(makeAxiosErr(400, { message: ['field1', 'field2'] }), 0);
    expect(result.details).toBe('field1, field2');
  });

  it('maps 401 with custom message and remaining attempts', () => {
    const result = getErrorFromResponse(makeAxiosErr(401, { message: 'Token expired' }), 2);
    expect(result.message).toBe('Token expired');
    expect(result.details).toBe('Sisa 2 percobaan.');
  });

  it('maps 403 status', () => {
    expect(getErrorFromResponse(makeAxiosErr(403, {}), 0).message).toBe('Akses ditolak');
  });

  it('falls back for non-Axios errors', () => {
    expect(getErrorFromResponse(new Error('boom'), 0)).toEqual({
      type: 'error',
      message: 'Login gagal',
      details: 'Terjadi kesalahan sistem. Silakan coba lagi.',
    });
  });

  it('falls back to default for unknown status', () => {
    expect(getErrorFromResponse(makeAxiosErr(418, { message: 'teapot' }), 0).message).toBe('teapot');
  });
});
