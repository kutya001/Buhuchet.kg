import { describe, expect, it } from 'vitest';
import { UI_TEXTS } from '../l10n/texts';
import {
  LEAD_DOCS_BY_FORM,
  LEAD_DOCS_KEEP_DAYS,
  LEAD_DOCS_KEEP_REJECTED_DAYS,
  LEAD_DOC_FORMAT_TYPES,
  LEAD_DOC_MAX_BYTES,
  leadApproveRefusal,
  leadDocFormat,
  leadDocFormatOfType,
  leadDocsManual,
  leadDocsProblem,
  leadDocStoredName,
  leadDocsMissing,
  leadDocValues,
  leadOwnerLogin,
  type LeadApproveState,
} from './lead-docs';

describe('leadDocValues — что нашёл разбор документов формы (прототип ldParse)', () => {
  it('берёт название, ИНН, ОКПО, руководителя и адрес из итога разбора', () => {
    const out = {
      err: null,
      res: {
        v: {
          name: 'ОсОО «Тест»',
          inn: '02711202310045',
          okpo: 31415926,
          head: ' Касымов Н. Б. ',
          addr: 'г. Бишкек',
          regNo: '1',
        },
      },
    };
    expect(leadDocValues(out)).toEqual({
      found: 'found',
      values: {
        firm: 'ОсОО «Тест»',
        inn: '02711202310045',
        okpo: '31415926',
        head: 'Касымов Н. Б.',
        address: 'г. Бишкек',
      },
    });
  });

  it('документы разных организаций — «diff» без данных', () => {
    expect(leadDocValues({ err: 'diff' })).toEqual({
      found: 'diff',
      values: { firm: '', inn: '', okpo: '', head: '', address: '' },
    });
  });

  it('ничего не распознано, ошибка итога или пустые поля — «none»', () => {
    expect(leadDocValues(null).found).toBe('none');
    expect(leadDocValues({ err: 'none' }).found).toBe('none');
    expect(leadDocValues({ err: 'mix' }).found).toBe('none');
    expect(leadDocValues({ err: null, res: { v: { regNo: '5' } } }).found).toBe('none');
  });
});

describe('leadDocsMissing — обязательные документы формы', () => {
  it('ИП — свидетельство ГНС, ОсОО — выписка и свидетельство Минюста', () => {
    expect(LEAD_DOCS_BY_FORM.ip).toEqual(['gns_cert']);
    expect(leadDocsMissing('ip', [])).toEqual(['gns_cert']);
    expect(leadDocsMissing('ip', ['gns_cert'])).toEqual([]);
    expect(leadDocsMissing('osoo', ['minjust_cert'])).toEqual(['extract']);
    expect(leadDocsMissing('osoo', ['gns_cert'])).toEqual(['extract', 'minjust_cert']);
    expect(leadDocsMissing('osoo', ['extract', 'minjust_cert'])).toEqual([]);
  });
});

describe('leadApproveRefusal — почему «Одобрить» неактивна (прототип ldApproveWhy)', () => {
  const ok: LeadApproveState = {
    hasOrg: false,
    status: 'new',
    tgLinked: true,
    docsState: 'ready',
    inn: '02711202310045',
    innTaken: false,
  };

  it('всё в порядке — можно', () => {
    expect(leadApproveRefusal(ok)).toBeNull();
    expect(leadApproveRefusal({ ...ok, status: 'in_progress' })).toBeNull();
  });

  it('причины по порядку прототипа', () => {
    expect(leadApproveRefusal({ ...ok, hasOrg: true, status: 'rejected' })).toBe('lead_org_exists');
    expect(leadApproveRefusal({ ...ok, status: 'rejected', tgLinked: false })).toBe(
      'lead_rejected',
    );
    expect(leadApproveRefusal({ ...ok, tgLinked: false, docsState: null })).toBe(
      'lead_no_telegram',
    );
    expect(leadApproveRefusal({ ...ok, docsState: null, innTaken: true })).toBe('lead_docs_gone');
    expect(leadApproveRefusal({ ...ok, docsState: 'pending' })).toBe('lead_docs_pending');
    expect(leadApproveRefusal({ ...ok, inn: '123' })).toBe('lead_inn_invalid');
    expect(leadApproveRefusal({ ...ok, inn: null })).toBe('lead_inn_invalid');
    expect(leadApproveRefusal({ ...ok, innTaken: true })).toBe('lead_inn_taken');
  });
});

describe('leadOwnerLogin — логин владельца в окне «Одобрить» (прототип ldLoginOf)', () => {
  const none = () => false;

  it('латиницей по имени заявителя, дефисы — точками', () => {
    expect(leadOwnerLogin('Нурлан Касымов', 'ОсОО «Тоо-Сервис»', none)).toBe('nurlan.kasymov');
  });

  it('без имени — по фирме, без обоих — owner', () => {
    expect(leadOwnerLogin('', 'ОсОО «Тоо-Сервис Учёт»', none)).toBe('too.servis.uchet');
    expect(leadOwnerLogin('', '', none)).toBe('owner');
    expect(leadOwnerLogin('!!!', '', none)).toBe('owner');
  });

  it('занятый логин — с номером', () => {
    const taken = new Set(['nurlan.kasymov', 'nurlan.kasymov2']);
    expect(leadOwnerLogin('Нурлан Касымов', '', (l) => taken.has(l))).toBe('nurlan.kasymov3');
  });

  it('не длиннее 24 знаков основы', () => {
    const login = leadOwnerLogin('Абдыкадырова Айпери Нурбековна-Токтогулова', '', none);
    expect(login.length).toBeLessThanOrEqual(24);
    expect(login).not.toMatch(/\.$/);
  });
});

describe('сроки хранения документов заявки в тексте согласия лендинга', () => {
  it('«после отказа — через 7 дней, без решения — через 30 дней» совпадает с правилом удаления', () => {
    const text = UI_TEXTS['land.consent.docs']?.ru ?? '';
    expect(text).toContain(`После отказа они удаляются через ${LEAD_DOCS_KEEP_REJECTED_DAYS} дней`);
    expect(text).toContain(`без решения — через ${LEAD_DOCS_KEEP_DAYS} дней`);
  });
});

// ОТКЛОНЕНИЕ: docs/deviations.md#И-10
describe('leadDocStoredName — имя документа заявки, под которым он хранится и переходит в файлы', () => {
  it('содержимое — PDF, поэтому и имя оканчивается на «.pdf»', () => {
    expect(leadDocStoredName(' Выписка.pdf ')).toBe('Выписка.pdf');
    expect(leadDocStoredName('СВИДЕТЕЛЬСТВО.PDF')).toBe('СВИДЕТЕЛЬСТВО.PDF');
    expect(leadDocStoredName('скан')).toBe('скан.pdf');
    expect(leadDocStoredName('Выписка.bat')).toBe('Выписка.bat.pdf');
    expect(leadDocStoredName('страница.html')).toBe('страница.html.pdf');
    const long = leadDocStoredName(`${'я'.repeat(255)}`);
    expect(long).toHaveLength(255);
    expect(long!.endsWith('я.pdf')).toBe(true);
  });

  it('маскировка под «.pdf» и неверные знаки — null', () => {
    for (const name of [
      'Выписка\u202Efdp.bat',
      'Выписка\u2066.pdf',
      'Выписка.pdf.',
      'папка/a.pdf',
      'a\\b.pdf',
      'a\u0000.pdf',
      '',
      '   ',
    ]) {
      expect(leadDocStoredName(name), JSON.stringify(name)).toBeNull();
    }
  });
});

describe('фото в заявке (доработки 19.12.2026, П11; прототип v211 ldKind, ldDocErr)', () => {
  const bytes = (...xs: (number | string)[]) =>
    new Uint8Array(
      xs.flatMap((x) => (typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : [x])),
    );

  it('вид файла — по первым байтам, а не по имени', () => {
    expect(leadDocFormat(bytes('%PDF-1.7\n'))).toBe('pdf');
    expect(leadDocFormat(bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 'JFIF'))).toBe('jpg');
    expect(leadDocFormat(bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a))).toBe('png');
    expect(leadDocFormat(bytes('RIFF', 0, 0, 0, 0, 'WEBPVP8 '))).toBe('webp');
    for (const brand of ['heic', 'heix', 'hevc', 'heim', 'heis', 'mif1', 'msf1']) {
      expect(leadDocFormat(bytes(0, 0, 0, 0x18, 'ftyp', brand, 0, 0, 0, 0)), brand).toBe('heic');
    }
    expect(leadDocFormat(bytes(0, 0, 0, 0x18, 'ftyp', 'isom'))).toBeNull();
    expect(leadDocFormat(bytes('RIFF', 0, 0, 0, 0, 'WAVE'))).toBeNull();
    expect(leadDocFormat(bytes('GIF89a'))).toBeNull();
    expect(leadDocFormat(bytes('MZ', 0x90, 0))).toBeNull();
    expect(leadDocFormat(bytes('%PD'))).toBeNull();
    expect(leadDocFormat(new Uint8Array())).toBeNull();
  });

  it('тип содержимого по виду и обратно', () => {
    expect(LEAD_DOC_FORMAT_TYPES.jpg).toBe('image/jpeg');
    expect(leadDocFormatOfType('image/heic')).toBe('heic');
    expect(leadDocFormatOfType('application/pdf')).toBe('pdf');
    expect(leadDocFormatOfType('image/gif')).toBeNull();
  });

  it('ошибки выбора по порядку прототипа: размер, вид, PDF с другими, больше 5 фото', () => {
    const jpg = { size: 1000, format: 'jpg' as const };
    const pdf = { size: 1000, format: 'pdf' as const };
    expect(leadDocsProblem([pdf])).toBeNull();
    expect(leadDocsProblem([jpg, jpg, jpg, jpg, jpg])).toBeNull();
    expect(leadDocsProblem([jpg, { size: LEAD_DOC_MAX_BYTES + 1, format: 'jpg' }])).toBe(
      'land.e.big',
    );
    expect(leadDocsProblem([{ size: LEAD_DOC_MAX_BYTES + 1, format: null }])).toBe('land.e.big');
    expect(leadDocsProblem([jpg, { size: 10, format: null }])).toBe('land.e.pdf');
    expect(leadDocsProblem([pdf, jpg])).toBe('land.e.mix');
    expect(leadDocsProblem([pdf, pdf])).toBe('land.e.mix');
    expect(leadDocsProblem([jpg, jpg, jpg, jpg, jpg, jpg])).toBe('land.e.photo5');
    expect(leadDocsProblem([pdf, jpg, jpg, jpg, jpg, jpg])).toBe('land.e.mix');
  });

  it('поля вручную: есть фото или ни один документ не распознан', () => {
    const pdf = (doc: unknown) => ({ contentType: 'application/pdf', doc });
    expect(leadDocsManual([pdf({ kind: 'ipsv' })])).toBe(false);
    expect(leadDocsManual([pdf({ kind: 'vyp' }), pdf(null)])).toBe(false);
    expect(leadDocsManual([pdf(null)])).toBe(true);
    expect(leadDocsManual([pdf({ kind: 'vyp' }), { contentType: 'image/jpeg', doc: null }])).toBe(
      true,
    );
    expect(leadDocsManual([])).toBe(true);
  });

  it('имя фото — с окончанием своего вида', () => {
    expect(leadDocStoredName('IMG_0001.JPG', 'jpg')).toBe('IMG_0001.JPG');
    expect(leadDocStoredName('выписка.jpeg', 'jpg')).toBe('выписка.jpeg');
    expect(leadDocStoredName('IMG_0001', 'jpg')).toBe('IMG_0001.jpg');
    expect(leadDocStoredName('скан.pdf', 'png')).toBe('скан.pdf.png');
    expect(leadDocStoredName('фото.heif', 'heic')).toBe('фото.heif');
    expect(leadDocStoredName('фото.bat', 'webp')).toBe('фото.bat.webp');
    expect(leadDocStoredName('фото\u202Egpj.bat', 'jpg')).toBeNull();
    const long = leadDocStoredName('я'.repeat(255), 'webp');
    expect(long).toHaveLength(255);
    expect(long!.endsWith('я.webp')).toBe(true);
  });
});
