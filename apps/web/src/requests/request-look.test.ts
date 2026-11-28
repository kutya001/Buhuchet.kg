import { defaultUiTexts } from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import { makeTranslate } from '../l10n/translate';
import type { ShellAccess } from '../shell/modules';
import { browserOf, requestDictText, requestWhereOf } from './request-look';

const t = makeTranslate(defaultUiTexts());
const access: ShellAccess = {
  admin: false,
  reportConfirm: false,
  payFirst: false,
  can: () => true,
  feature: () => true,
};

describe('«Где» запроса (блок 2, п. 2; прототип `reqWhere`)', () => {
  it('модуль → вкладка → окно, адрес без параметров, версия, браузер, размер и время по Бишкеку', () => {
    const where = requestWhereOf(t, {
      pathname: '/app/reports/all',
      access,
      windowTitle: 'Отчёт № 12',
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
      width: 1440,
      height: 900,
      now: new Date('2026-11-28T06:30:00Z'),
    });
    expect(where.path).toBe('Отчеты для сдачи → Все отчёты → окно «Отчёт № 12»');
    expect(where.hash).toBe('#reports.all');
    expect(where.ver).toMatch(/^v\d+/);
    expect(where.br).toBe('Chrome 131');
    expect(where.scr).toBe('1440×900');
    expect(where.at).toBe('2026-11-28 12:30');
  });

  it('незнакомый экран — пустой путь; без окна — без «окно «…»»', () => {
    const where = requestWhereOf(t, {
      pathname: '/app/nope',
      access,
      windowTitle: null,
      userAgent: '',
      width: 390,
      height: 844,
      now: new Date('2026-11-28T00:00:00Z'),
    });
    expect(where.path).toBe('');
    expect(where.hash).toBe('#nope');
    expect(where.br).toBe('-');
  });

  it('браузер — по строке агента: Edge и Яндекс раньше Chrome, Safari по Version', () => {
    expect(browserOf('Chrome/120.0 Edg/120.0', '-')).toBe('Edge 120');
    expect(browserOf('Chrome/120 YaBrowser/24.1', '-')).toBe('Yandex 24');
    expect(browserOf('Version/17.2 Mobile/15E148 Safari/604.1', '-')).toBe('Safari 17');
    expect(browserOf('Firefox/133.0', '-')).toBe('Firefox 133');
  });
});

describe('Справочник запроса', () => {
  it('у «Другое» — из формы, у остальных — название справочника формы, без формы — пусто', () => {
    expect(requestDictText(t, { formId: 'other', dict: 'Мой справочник' })).toBe('Мой справочник');
    expect(requestDictText(t, { formId: 'type', dict: '' })).toBe('Виды отчётов');
    expect(requestDictText(t, { formId: null, dict: 'x' })).toBe('');
  });
});
