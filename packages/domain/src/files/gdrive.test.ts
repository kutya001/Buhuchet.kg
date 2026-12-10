import { describe, expect, it } from 'vitest';
import { gdriveFetchOf, gdriveFileName } from './gdrive';

describe('файл с Google Диска (доработки 08.12.2026, П3)', () => {
  it('обычный файл скачивается как есть, имя не меняется', () => {
    const how = gdriveFetchOf('application/pdf');
    expect(how).toEqual({ kind: 'download' });
    expect(gdriveFileName('Договор 2026.pdf', how!)).toBe('Договор 2026.pdf');
  });

  it('документ и презентация Google — PDF, таблица Google — Excel, с расширением', () => {
    const doc = gdriveFetchOf('application/vnd.google-apps.document')!;
    const slides = gdriveFetchOf('application/vnd.google-apps.presentation')!;
    const sheet = gdriveFetchOf('application/vnd.google-apps.spreadsheet')!;
    expect(doc).toMatchObject({ kind: 'export', mimeType: 'application/pdf' });
    expect(slides).toMatchObject({ kind: 'export', mimeType: 'application/pdf' });
    expect(sheet).toMatchObject({ kind: 'export', extension: '.xlsx' });
    expect(gdriveFileName('Акт сверки с ГНС', doc)).toBe('Акт сверки с ГНС.pdf');
    expect(gdriveFileName('Расчёт.XLSX', sheet)).toBe('Расчёт.XLSX');
    expect(gdriveFileName('  ', slides)).toBe('Файл.pdf');
  });

  it('папки, ярлыки, формы и прочее Google — нельзя', () => {
    for (const kind of ['folder', 'shortcut', 'form', 'site', 'map', 'drawing', 'jam']) {
      expect(gdriveFetchOf(`application/vnd.google-apps.${kind}`)).toBeNull();
    }
  });
});
