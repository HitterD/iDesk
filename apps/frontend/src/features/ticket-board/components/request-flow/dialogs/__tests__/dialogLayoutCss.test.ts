import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(__dirname, '../../../../../../index.css'), 'utf8');
const rule = (selector: string): string => {
    const start = css.indexOf(`
${selector} {`);
    return start < 0 ? '' : css.slice(start, css.indexOf('}', start));
};

describe('dialog layout on short viewports', () => {
    it('the body scrolls and sizes its rows to content, so the unit list cannot collapse to 0 height', () => {
        const body = rule('.req-dialog__body');
        expect(body).toContain('overflow-y: auto');
        expect(body).toContain('min-height: 0');
        expect(body).toContain('grid-auto-rows: max-content');
    });
    it('the unit list keeps its own cap', () => {
        expect(rule('.req-dialog__units')).toContain('max-height: 40vh');
    });
});
