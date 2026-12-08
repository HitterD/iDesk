import { beforeEach, describe, expect, it } from 'vitest';
import { clearListScrollMemory, recallListScroll, rememberListScroll } from '../listScrollMemory';

beforeEach(clearListScrollMemory);

describe('listScrollMemory', () => {
    it('restores only on a restore navigation to the same URL', () => {
        rememberListScroll('/tickets/list', '?status=OPEN&page=2', 640);
        expect(recallListScroll('/tickets/list', '?status=OPEN&page=2', true)).toBe(640);
        expect(recallListScroll('/tickets/list', '?status=OPEN&page=2', false)).toBe(0);
        expect(recallListScroll('/tickets/list', '?status=CLOSED', true)).toBe(0);
    });

    it('ignores pages that are not lists', () => {
        rememberListScroll('/dashboard', '', 300);
        expect(recallListScroll('/dashboard', '', true)).toBe(0);
    });
});
