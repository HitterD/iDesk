import { hasOnlyValidSheetFormats, isValidBorder, isValidSheetFormatLine, MAX_SHEET_CELLS, MAX_SHEET_STYLES, stripSheetFormat } from './sheet-format.validator';
import { validateNoteDocument } from '../../../modules/ticketing/notes/ticket-note-document.validation';

const line = (json: string) => `<!--idesk-sheet ${json}-->`;
const VALID = line('{"v":1,"s":[{"b":1,"f":"#FFC7CE","c":"#9C0006","a":"center","d":"top-medium bottom-thick"},{"i":1}],"r":["1*2,0","2,0,0"],"m":[[0,0,2,1]]}');
const TABLE = '| a | b | c |\n| --- | --- | --- |\n| d | e | f |';

describe('sheet format line validator', () => {
    it('accepts a well-formed line', () => {
        expect(isValidSheetFormatLine(VALID)).toBe(true);
        expect(hasOnlyValidSheetFormats(`Hasil:\n\n${TABLE}\n${VALID}`)).toBe(true);
    });

    it.each([
        ['css injection in fill', '{"v":1,"s":[{"f":"red;background:url(javascript:x)"}],"r":[""],"m":[]}'],
        ['lowercase / short hex', '{"v":1,"s":[{"c":"#fff"}],"r":[""],"m":[]}'],
        ['free style key', '{"v":1,"s":[{"style":"color:red"}],"r":[""],"m":[]}'],
        ['bold not 1', '{"v":1,"s":[{"b":true}],"r":[""],"m":[]}'],
        ['bad align', '{"v":1,"s":[{"a":"justify"}],"r":[""],"m":[]}'],
        ['bad border', '{"v":1,"s":[{"d":"top-thin"}],"r":[""],"m":[]}'],
        ['duplicate border side', '{"v":1,"s":[{"d":"top-medium top-thick"}],"r":[""],"m":[]}'],
        ['style index beyond styles', '{"v":1,"s":[{"b":1}],"r":["5"],"m":[]}'],
        ['garbage run', '{"v":1,"s":[{"b":1}],"r":["1;x"],"m":[]}'],
        ['zero-length run', '{"v":1,"s":[{"b":1}],"r":["1*0"],"m":[]}'],
        ['row over 50 cells', '{"v":1,"s":[{"b":1}],"r":["1*50,0"],"m":[]}'],
        ['span too big', '{"v":1,"s":[],"r":[""],"m":[[0,0,51,1]]}'],
        ['span of one', '{"v":1,"s":[],"r":[""],"m":[[0,0,1,1]]}'],
        ['negative index', '{"v":1,"s":[],"r":[""],"m":[[-1,0,2,1]]}'],
        ['float', '{"v":1,"s":[],"r":[""],"m":[[0,0,2.5,1]]}'],
        ['extra key', '{"v":1,"s":[],"r":[""],"m":[],"html":"x"}'],
        ['version', '{"v":9,"s":[],"r":[""],"m":[]}'],
        ['not json', '{v:1}'],
        ['proto key', '{"v":1,"s":[{"__proto__":{"b":1}}],"r":[""],"m":[]}'],
    ])('rejects %s', (_name, json) => {
        expect(isValidSheetFormatLine(line(json))).toBe(false);
        expect(hasOnlyValidSheetFormats(`${TABLE}\n${line(json)}`)).toBe(false);
    });

    it('rejects markup smuggled after the comment', () => {
        expect(hasOnlyValidSheetFormats('<!--idesk-sheet {"v":1,"s":[],"r":[],"m":[]}--><img src=x onerror=alert(1)>')).toBe(false);
    });

    it('rejects oversized payloads', () => {
        const styles = Array.from({ length: MAX_SHEET_STYLES + 44 }, () => '{"b":1}').join(',');
        expect(isValidSheetFormatLine(line(`{"v":1,"s":[${styles}],"r":[""],"m":[]}`))).toBe(false);
    });

    it('accepts the 1 000-style cap exactly and rejects one more (shared with the frontend encoder)', () => {
        // The encoder clamps to this boundary (sheetFormat.ts MAX_SHEET_STYLES): off by one here would
        // make every table at the cap lose all of its formats.
        expect(MAX_SHEET_STYLES).toBe(1_000);
        const atCap = Array.from({ length: MAX_SHEET_STYLES }, () => '{"b":1}').join(',');
        expect(isValidSheetFormatLine(line(`{"v":1,"s":[${atCap}],"r":["${MAX_SHEET_STYLES}"],"m":[]}`))).toBe(true);
        const overCap = Array.from({ length: MAX_SHEET_STYLES + 1 }, () => '{"b":1}').join(',');
        expect(isValidSheetFormatLine(line(`{"v":1,"s":[${overCap}],"r":["${MAX_SHEET_STYLES}"],"m":[]}`))).toBe(false);
    });

    it('accepts a medium sheet up to the 10 000-cell cap and rejects more rows', () => {
        expect(MAX_SHEET_CELLS).toBe(10_000);
        const rows = (count: number) => JSON.stringify(Array.from({ length: count }, () => '1*7'));
        expect(isValidSheetFormatLine(line(`{"v":1,"s":[{"b":1}],"r":${rows(1_400)},"m":[[1399,0,2,1]]}`))).toBe(true);
        expect(isValidSheetFormatLine(line(`{"v":1,"s":[{"b":1}],"r":${rows(MAX_SHEET_CELLS + 1)},"m":[]}`))).toBe(false);
    });

    it('leaves ordinary text alone and strips format lines for previews', () => {
        expect(hasOnlyValidSheetFormats('halo <!-- bukan format -->')).toBe(true);
        expect(stripSheetFormat(`${TABLE}\n${VALID}`)).toBe(TABLE);
        expect(isValidBorder('left-thick right-medium')).toBe(true);
    });
});

describe('note document cell format attributes', () => {
    const doc = (attrs: Record<string, unknown>) => ({ type: 'doc', content: [{ type: 'table', content: [{ type: 'tableRow', content: [
        { type: 'tableCell', attrs, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [{ type: 'italic' }] }] }] }] }] }] });
    it('accepts validated fill, color and border', () => {
        expect(() => validateNoteDocument(doc({ colspan: 2, fill: '#FFC7CE', color: '#9C0006', border: 'bottom-thick', align: 'center' }), [])).not.toThrow();
        expect(() => validateNoteDocument(doc({ fill: null, color: null, border: null }), [])).not.toThrow();
    });
    it.each([
        [{ fill: 'red' }], [{ color: 'expression(alert(1))' }], [{ border: '1px solid red' }], [{ style: 'color:red' }], [{ fill: '#ffc7ce' }],
    ])('rejects %j', attrs => {
        expect(() => validateNoteDocument(doc(attrs), [])).toThrow();
    });
});
