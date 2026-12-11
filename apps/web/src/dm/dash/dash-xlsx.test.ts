import { describe, expect, it } from 'vitest';
import {
  columnName,
  crc32,
  dashXlsx,
  dashXlsxName,
  sheetName,
  xlsxValue,
  xmlText,
  zipStored,
} from './dash-xlsx';

const enc = new TextEncoder();

/** Читает ZIP без сжатия: имя файла → текст (центральный каталог, как Excel). */
function unzipStored(buf: Uint8Array): Map<string, string> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const end = buf.length - 22;
  expect(dv.getUint32(end, true)).toBe(0x06054b50);
  const count = dv.getUint16(end + 10, true);
  let at = dv.getUint32(end + 16, true);
  const out = new Map<string, string>();
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    expect(dv.getUint32(at, true)).toBe(0x02014b50);
    const crc = dv.getUint32(at + 16, true);
    const size = dv.getUint32(at + 20, true);
    const nameLen = dv.getUint16(at + 28, true);
    const local = dv.getUint32(at + 42, true);
    const name = dec.decode(buf.subarray(at + 46, at + 46 + nameLen));
    expect(dv.getUint32(local, true)).toBe(0x04034b50);
    const start = local + 30 + dv.getUint16(local + 26, true);
    const data = buf.subarray(start, start + size);
    expect(crc32(data)).toBe(crc);
    out.set(name, dec.decode(data));
    at += 46 + nameLen;
  }
  return out;
}

describe('«В Excel» у элемента дашборда (этап 2, блок 1 п. 10)', () => {
  it('crc32 — как у ZIP: известные значения', () => {
    expect(crc32(enc.encode(''))).toBe(0);
    expect(crc32(enc.encode('123456789'))).toBe(0xcbf43926);
    expect(crc32(enc.encode('The quick brown fox jumps over the lazy dog'))).toBe(0x414fa339);
  });

  it('текст ячейки: знаки XML экранированы, управляющие убраны', () => {
    expect(xmlText('a<b>&"c"')).toBe('a&lt;b&gt;&amp;&quot;c&quot;');
    expect(xmlText('до\u0001\u0008\u000bпосле\tи\nещё')).toBe('допосле\tи\nещё');
  });

  it('буквы столбцов', () => {
    expect([0, 25, 26, 27, 51, 52, 701, 702].map(columnName)).toEqual([
      'A',
      'Z',
      'AA',
      'AB',
      'AZ',
      'BA',
      'ZZ',
      'AAA',
    ]);
  });

  it('значение ячейки: тыйыны — сомы, числа округлены до сотых, текст — текстом', () => {
    expect(xlsxValue(125050, 'money')).toBe(1250.5);
    expect(xlsxValue('99', 'money')).toBe(0.99);
    expect(xlsxValue(1.005, 'n')).toBe(1);
    expect(xlsxValue(2.346, 'n')).toBe(2.35);
    expect(xlsxValue(12, 't')).toBe('12');
    expect(xlsxValue(null, 'money')).toBeNull();
    expect(xlsxValue('нет', 'n')).toBeNull();
  });

  it('имя листа — название элемента без []:*?/\\ и не длиннее 31 знака', () => {
    expect(sheetName('Выручка [2026]: всего / месяц?')).toBe('Выручка  2026   всего   месяц');
    expect(sheetName('а'.repeat(40))).toHaveLength(31);
    expect(sheetName(' *?: ')).toBe('Sheet1');
    expect(sheetName('')).toBe('Sheet1');
  });

  it('имя файла — название элемента и дата, без запрещённых знаков', () => {
    expect(dashXlsxName('Долг: по "сотрудникам"/месяцам', '11.12.2026')).toBe(
      'Долг  по  сотрудникам месяцам 11.12.2026.xlsx',
    );
    expect(dashXlsxName('я'.repeat(100), '11.12.2026')).toBe(`${'я'.repeat(80)} 11.12.2026.xlsx`);
  });

  it('ZIP: смещения, размеры и crc сходятся, имена в UTF-8', () => {
    const z = zipStored([
      { name: 'a.txt', data: enc.encode('привет') },
      { name: 'папка/б.xml', data: enc.encode('<x/>') },
    ]);
    const files = unzipStored(z);
    expect([...files.keys()]).toEqual(['a.txt', 'папка/б.xml']);
    expect(files.get('a.txt')).toBe('привет');
    expect(files.get('папка/б.xml')).toBe('<x/>');
  });

  it('книга: шесть частей, лист назван переданным именем, заголовок жирный и закреплён, деньги — сомами', () => {
    const book = dashXlsx(
      {
        head: ['Контрагент', 'Сумма', 'Кол-во'],
        types: ['t', 'money', 'n'],
        rows: [
          ['ОсОО «Ак & Тоо»', 125050, 3],
          ['ИП <Асанов>', null, 1.234],
        ],
      },
      'Долг: по контрагентам',
    );
    const files = unzipStored(book);
    expect([...files.keys()].sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/workbook.xml',
      'xl/worksheets/sheet1.xml',
    ]);
    expect(files.get('xl/workbook.xml')).toContain('<sheet name="Долг  по контрагентам"');
    const sheet = files.get('xl/worksheets/sheet1.xml')!;
    expect(sheet).toContain('state="frozen"');
    expect(sheet).toContain(
      '<c r="A1" t="inlineStr" s="1"><is><t xml:space="preserve">Контрагент</t>',
    );
    expect(sheet).toContain(
      '<c r="A2" t="inlineStr"><is><t xml:space="preserve">ОсОО «Ак &amp; Тоо»</t>',
    );
    expect(sheet).toContain('<c r="B2" s="2"><v>1250.5</v></c>');
    expect(sheet).toContain('<c r="C2"><v>3</v></c>');
    expect(sheet).toContain('ИП &lt;Асанов&gt;');
    expect(sheet).not.toContain('r="B3"');
    expect(sheet).toContain('<c r="C3"><v>1.23</v></c>');
  });
});
