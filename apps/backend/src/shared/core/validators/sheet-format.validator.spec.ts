import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ReplyMessageDto } from '../../../modules/ticketing/dto/reply-message.dto';
import { hasOnlyValidSheetFormats, isValidBorder, isValidSheetFormatLine, stripSheetFormat } from './sheet-format.validator';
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
        const styles = Array.from({ length: 300 }, () => '{"b":1}').join(',');
        expect(isValidSheetFormatLine(line(`{"v":1,"s":[${styles}],"r":[""],"m":[]}`))).toBe(false);
    });

    it('accepts the 256-style cap exactly and rejects one more (shared with the frontend encoder)', () => {
        // The encoder clamps to this boundary (sheetFormat.ts MAX_SHEET_STYLES): off by one here would
        // make every table at the cap lose all of its formats.
        const atCap = Array.from({ length: 256 }, () => '{"b":1}').join(',');
        expect(isValidSheetFormatLine(line(`{"v":1,"s":[${atCap}],"r":["256"],"m":[]}`))).toBe(true);
        const overCap = Array.from({ length: 257 }, () => '{"b":1}').join(',');
        expect(isValidSheetFormatLine(line(`{"v":1,"s":[${overCap}],"r":["256"],"m":[]}`))).toBe(false);
    });

    it('leaves ordinary text alone and strips format lines for previews', () => {
        expect(hasOnlyValidSheetFormats('halo <!-- bukan format -->')).toBe(true);
        expect(stripSheetFormat(`${TABLE}\n${VALID}`)).toBe(TABLE);
        expect(isValidBorder('left-thick right-medium')).toBe(true);
    });

    it('is enforced on chat replies', async () => {
        const dto = (content: string) => plainToInstance(ReplyMessageDto, { ticketId: '7d1e1b0e-3c1f-4b5d-9a7e-2f4b8c9d0e1f', content });
        expect(await validate(dto(`${TABLE}\n${VALID}`))).toHaveLength(0);
        const errors = await validate(dto(`${TABLE}\n${line('{"v":1,"s":[{"f":"url(x)"}],"r":[""],"m":[]}')}`));
        expect(errors.map(error => error.property)).toEqual(['content']);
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
