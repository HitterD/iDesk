import { describe, expect, it } from 'vitest';
import { buildForwardContent, forwardableText, parseForward } from '../forwardMessage';

describe('forwarded messages', () => {
    it('writes where the message came from, quotes it and adds the note', () => {
        const content = buildForwardContent({ text: 'Buka File Explorer\nlalu masuk', sourceLabel: '#TKT-2398', senderName: 'Budi', note: 'Coba ini ya' });
        expect(content).toBe('↪ Diteruskan dari #TKT-2398 · Budi\n> Buka File Explorer\n> lalu masuk\n\nCoba ini ya');
        expect(parseForward(content)).toEqual({ origin: '#TKT-2398 · Budi', text: 'Buka File Explorer\nlalu masuk', note: 'Coba ini ya' });
    });

    it('reads a forward without a note', () => {
        const content = buildForwardContent({ text: 'Printer sudah normal', sourceLabel: '#TKT-1', senderName: 'Dewi' });
        expect(parseForward(content)).toEqual({ origin: '#TKT-1 · Dewi', text: 'Printer sudah normal', note: '' });
    });

    it('puts the @mentions in front of the note', () => {
        const content = buildForwardContent({ text: 'Cek ini', sourceLabel: '#TKT-1', senderName: 'Dewi', note: 'tolong', mentionNames: ['Budi Santoso', 'Rizky'] });
        expect(parseForward(content)?.note).toBe('@Budi Santoso @Rizky tolong');
        expect(buildForwardContent({ text: '🙏', sourceLabel: '#TKT-1', senderName: 'Dewi', mentionNames: ['Budi'] })).toContain('> 🙏');
    });

    it('keeps a sticker a sticker', () => {
        expect(buildForwardContent({ text: '🙏', sourceLabel: '#TKT-1', senderName: 'Dewi' })).toBe('🙏');
    });

    it('forwards only the body of a reply and the original text of a forward', () => {
        expect(forwardableText('↩ Budi: halo\n\nIni jawabannya')).toBe('Ini jawabannya');
        const forwarded = buildForwardContent({ text: 'Teks asli', sourceLabel: '#TKT-1', senderName: 'Dewi', note: 'catatan' });
        expect(forwardableText(forwarded)).toBe('Teks asli');
    });

    it('ignores ordinary messages', () => {
        expect(parseForward('Halo Pak')).toBeNull();
        expect(parseForward('↪ Diteruskan dari #TKT-1 · Dewi')).toBeNull();
    });
});
