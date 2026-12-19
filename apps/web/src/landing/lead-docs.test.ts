import { LEAD_DOC_MAX_BYTES } from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import {
  docMissingKey,
  foundNote,
  leadDocErrorKey,
  leadDocFilesCheck,
  leadDocsManual,
  valuesAfterFormSwitch,
  valuesAfterRead,
} from './lead-docs';

// Документы формы «Оставить заявку» (доработки 14.11.2026, блок 1; прототип v114 modules/lead-docs.js:
// ldDocErr, ldDocsBind, ldParse, ldMarkSync, ldFoundSync).

const empty = { name: '', firm: '', inn: '', okpo: '', head: '', address: '' };
const pdf = (name: string, body: BlobPart, type = 'application/pdf') =>
  new File([body], name, { type });

describe('документ формы: PDF или до 5 фото до загрузки (прототип v211 ldKind, ldDocErr)', () => {
  const jpg = (name: string, tail = 'x') =>
    new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), tail], name, { type: 'image/jpeg' });
  const png = (name: string) =>
    new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], name, {
      type: 'image/png',
    });

  it('вид файла — по началу, а не по имени: PDF и фото годятся, остальное — «Только PDF или фото»', async () => {
    expect(await leadDocFilesCheck([pdf('Свидетельство.pdf', '%PDF-1.7 ...')])).toEqual({
      problem: null,
      formats: ['pdf'],
    });
    // Имя без «.pdf», но начало PDF — годится; «.jpg» с началом PDF — это PDF.
    expect(await leadDocFilesCheck([pdf('vypiska', '%PDF-1.4')])).toMatchObject({
      formats: ['pdf'],
    });
    expect(await leadDocFilesCheck([pdf('photo.jpg', '%PDF-1.7', 'image/jpeg')])).toMatchObject({
      formats: ['pdf'],
    });
    expect(await leadDocFilesCheck([jpg('IMG_1.heic'), png('стр2')])).toEqual({
      problem: null,
      formats: ['jpg', 'png'],
    });
    expect(await leadDocFilesCheck([pdf('scan.pdf', 'MZ это не PDF')])).toEqual({
      problem: 'land.e.pdf',
    });
    expect(await leadDocFilesCheck([pdf('a.pdf', '%PD')])).toEqual({ problem: 'land.e.pdf' });
  });

  it('PDF с другими файлами — «Приложите один PDF или до 5 фото», шестое фото — «Не больше 5 фото»', async () => {
    expect(await leadDocFilesCheck([pdf('a.pdf', '%PDF-1.7'), jpg('b.jpg')])).toEqual({
      problem: 'land.e.mix',
    });
    const five = Array.from({ length: 5 }, (_, i) => jpg(`${i}.jpg`));
    expect(await leadDocFilesCheck(five)).toMatchObject({ problem: null });
    expect(await leadDocFilesCheck([...five, jpg('6.jpg')])).toEqual({ problem: 'land.e.photo5' });
  });

  it('больше 20 МБ — «Файл больше 20 МБ», ровно 20 МБ — можно', async () => {
    const big = new Uint8Array(LEAD_DOC_MAX_BYTES + 1);
    big.set(new TextEncoder().encode('%PDF-'));
    expect(await leadDocFilesCheck([pdf('big.pdf', big)])).toEqual({ problem: 'land.e.big' });
    expect(
      await leadDocFilesCheck([pdf('max.pdf', big.slice(0, LEAD_DOC_MAX_BYTES))]),
    ).toMatchObject({ problem: null });
  });

  it('поля вручную: выбрано фото или разбор ничего не нашёл', () => {
    expect(leadDocsManual({ gns_cert: { photo: false } }, 'found')).toBe(false);
    expect(leadDocsManual({ gns_cert: { photo: false } }, 'none')).toBe(true);
    expect(
      leadDocsManual({ extract: { photo: false }, minjust_cert: { photo: true } }, 'found'),
    ).toBe(true);
    expect(leadDocsManual({}, '')).toBe(false);
  });

  it('отказ сервера: «Только PDF» и «Файл больше 20 МБ» — текстом словаря, остальное — по коду', () => {
    expect(leadDocErrorKey({ code: 'lead_doc_pdf', message: '' })).toBe('land.e.pdf');
    expect(leadDocErrorKey({ code: 'lead_doc_big', message: '' })).toBe('land.e.big');
    expect(leadDocErrorKey({ code: 'lead_doc_mix', message: '' })).toBe('land.e.mix');
    expect(leadDocErrorKey({ code: 'lead_upload_limit', message: '' })).toBeNull();
  });

  it('«Приложите …» по виду документа', () => {
    expect(docMissingKey('gns_cert')).toBe('land.e.doc.gns');
    expect(docMissingKey('extract')).toBe('land.e.doc.vyp');
    expect(docMissingKey('minjust_cert')).toBe('land.e.doc.mj');
  });
});

describe('документы формы: подстановка из разбора', () => {
  it('найденное — в пустые поля; поправленное заявителем новый разбор не перезаписывает', () => {
    const first = valuesAfterRead(
      { ...empty, firm: 'ИП Асанов' },
      {},
      {
        firm: 'ИП Токтогулов',
        inn: '21503199010001',
        address: 'г. Бишкек',
      },
    );
    // Фирму заявитель уже ввёл сам — она остаётся.
    expect(first.values).toMatchObject({
      firm: 'ИП Асанов',
      inn: '21503199010001',
      address: 'г. Бишкек',
    });
    expect(first.auto).toEqual({ inn: '21503199010001', address: 'г. Бишкек' });
    // Заявитель поправил адрес; второй разбор меняет только подставленное прежним (ИНН).
    const edited = { ...first.values, address: 'г. Бишкек, ул. Киевская, 15' };
    const second = valuesAfterRead(edited, first.auto, {
      inn: '21503199010002',
      address: 'г. Ош',
      head: 'Токтогулов А.',
    });
    expect(second.values).toMatchObject({
      inn: '21503199010002',
      address: 'г. Бишкек, ул. Киевская, 15',
      head: 'Токтогулов А.',
    });
    expect(second.auto).toEqual({
      inn: '21503199010002',
      address: 'г. Бишкек',
      head: 'Токтогулов А.',
    });
  });

  it('смена «ОсОО ↔ ИП»: подставленное очищается, поправленное заявителем остаётся', () => {
    const values = {
      ...empty,
      name: 'Азамат',
      firm: 'ОсОО «Альфа»',
      inn: '01811201810457',
      address: 'г. Бишкек, ул. Киевская, 15',
    };
    const auto = { firm: 'ОсОО «Альфа»', inn: '01811201810457', address: 'г. Бишкек' };
    expect(valuesAfterFormSwitch(values, auto)).toEqual({
      ...values,
      firm: '',
      inn: '',
      // Адрес поправлен — не трогается; имя не из документов.
      address: 'г. Бишкек, ул. Киевская, 15',
    });
  });
});

describe('строка под документами', () => {
  it('«Читаем документы…», «нашли», «разные организации»; «ничего не нашли» — не строкой, а предупреждением (v211)', () => {
    expect(foundNote(true, 'found')).toMatchObject({ key: 'land.f.docs.reading', tone: 'info' });
    expect(foundNote(false, '')).toBeNull();
    expect(foundNote(false, 'found')).toEqual({
      key: 'land.f.docs.found',
      tone: 'info',
      icon: 'check',
    });
    expect(foundNote(false, 'none')).toBeNull();
    expect(foundNote(false, 'diff')).toMatchObject({ key: 'land.f.docs.diff', tone: 'warn' });
  });
});
