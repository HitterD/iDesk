import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// jsdom cannot hit-test, so this guards the two CSS facts that keep the signer list on top of the cards below it.
const css = readFileSync('src/features/client/components/create-request/eform-create.css', 'utf8');
const entrance = css.split('\n').filter((line) => /animation:\s*ef-rise\b/.test(line));

describe('E-Form section entrance', () => {
    it('leaves no filled transform behind, which would trap dropdowns in a stacking context', () => {
        expect(entrance).toHaveLength(1);
        expect(entrance[0]).toMatch(/\bbackwards;/);
        expect(entrance[0]).not.toMatch(/\b(both|forwards)\b/);
    });

    it('does not animate the signer section, so its list stays on top during the entrance too', () => {
        expect(entrance[0]).toContain(':not([data-sec="approvers"])');
    });
});
