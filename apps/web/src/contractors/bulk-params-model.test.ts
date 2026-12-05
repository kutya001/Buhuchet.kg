import { defaultUiTexts, type PermissionId } from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import { makeTranslate } from '../l10n/translate';
import {
  EMPTY_PARAMS_DRAFT,
  paramNeed,
  paramsDoneText,
  paramShort,
  paramsValues,
  paramValueText,
  shownParams,
  skippedLines,
} from './bulk-params-model';

// Окно «Изменить параметры» у выбранных (прототип v189 `cpParamsDlg`): поля, запрос и строки шага 2.

const t = makeTranslate(defaultUiTexts());
const only =
  (...ps: PermissionId[]) =>
  (p: PermissionId) =>
    ps.includes(p);
const E1 = '00000000-0000-4000-8000-000000000001';

describe('«Изменить параметры»: поля окна', () => {
  it('параметра выключенной функции нет; порядок — как в окне', () => {
    expect(shownParams(() => false)).toEqual(['svc', 'resp']);
    expect(shownParams((f) => f === 'taxpay')).toEqual(['pays', 'needf', 'svc', 'resp']);
    expect(shownParams((f) => f === 'taxpay' || f === 'files')).toEqual([
      'pays',
      'needf',
      'needpf',
      'svc',
      'resp',
    ]);
    expect(shownParams(() => true)).toEqual([
      'pays',
      'one',
      'needf',
      'needpf',
      'page',
      'svc',
      'resp',
    ]);
  });

  it('«Нужно право «…»»: все нужные — через запятую, хватит одного — через «или»', () => {
    expect(paramNeed(t, 'pays', only('createCp'))).toBeNull();
    expect(paramNeed(t, 'pays', only())).toBe('Нужно право «Создавать и изменять контрагентов»');
    expect(paramNeed(t, 'one', only('createCp'))).toBe(
      'Нужно право «Видеть плату за обслуживание»',
    );
    expect(paramNeed(t, 'one', only())).toBe(
      'Нужно право «Создавать и изменять контрагентов», «Видеть плату за обслуживание»',
    );
    expect(paramNeed(t, 'resp', only('assign'))).toBeNull();
    expect(paramNeed(t, 'resp', only())).toBe(
      'Нужно право «Назначать отчёты контрагентам» или «Создавать и изменять контрагентов»',
    );
    expect(paramNeed(t, 'svc', only())).toBe('Нужно право «Приостанавливать контрагентов»');
    expect(paramNeed(t, 'page', only())).toBe('Нужно право «Управлять страницей контрагента»');
  });

  it('в запрос — только выбранные открытые поля, «Да / Нет» — булевы', () => {
    const draft = {
      ...EMPTY_PARAMS_DRAFT,
      pays: 'org',
      one: '0',
      needf: '1',
      needpf: '0',
      svc: 'pause',
      resp: E1,
    };
    expect(paramsValues(draft, ['pays', 'one', 'needf', 'needpf', 'svc', 'resp'])).toEqual({
      pays: 'org',
      one: false,
      needf: true,
      needpf: false,
      svc: 'pause',
      resp: E1,
    });
    // Закрытое поле (нет права) не уходит, даже если что-то выбрано раньше.
    expect(paramsValues(draft, ['svc'])).toEqual({ svc: 'pause' });
    expect(paramsValues(EMPTY_PARAMS_DRAFT, ['pays', 'page'])).toEqual({});
    expect(paramsValues({ ...EMPTY_PARAMS_DRAFT, page: 'off' }, ['page'])).toEqual({ page: 'off' });
  });
});

describe('«Изменить параметры»: шаг «Проверьте, что изменится»', () => {
  const employees = [{ id: E1, shortName: 'Айгуль С.' }];

  it('значение словами: месяц приостановки, сотрудник, вариант поля', () => {
    const draft = { ...EMPTY_PARAMS_DRAFT, svc: 'pause', resp: E1, pays: 'emp', page: 'on' };
    expect(paramValueText(t, 'svc', draft, '2027-01', employees)).toBe(
      'приостановить с января 2027',
    );
    expect(paramValueText(t, 'resp', draft, '2027-01', employees)).toBe('Айгуль С.');
    expect(paramValueText(t, 'pays', draft, '2027-01', employees)).toBe(
      'На кошелёк ответственного сотрудника',
    );
    expect(paramValueText(t, 'page', draft, '2027-01', employees)).toBe('Включить');
    expect(paramValueText(t, 'svc', { ...draft, svc: 'resume' }, '2027-01', employees)).toBe(
      'Возобновить',
    );
  });

  it('«Пропускаются»: название, параметр до двоеточия, причина; больше 40 — «и ещё N»', () => {
    expect(paramShort(t, 'one')).toBe('Платит одной суммой');
    const one = {
      id: E1,
      name: 'ОсОО «Ала-Тоо»',
      param: 'one' as const,
      reason: 'one_off' as const,
    };
    expect(skippedLines(t, [one])).toEqual({
      lines: ['ОсОО «Ала-Тоо» — Платит одной суммой: разовый контрагент'],
      more: 0,
    });
    const many = Array.from({ length: 43 }, () => ({
      ...one,
      param: 'svc' as const,
      reason: 'paused' as const,
    }));
    const out = skippedLines(t, many);
    expect(out.lines).toHaveLength(40);
    expect(out.lines[0]).toBe('ОсОО «Ала-Тоо» — Обслуживание: обслуживание уже приостановлено');
    expect(out.more).toBe(3);
  });

  it('итог: «Изменено: N контрагентов; пропущено: M» — пропущены выбранные без изменений', () => {
    const r = { selected: 5, changed: 2, counts: [], skipped: [], applied: true };
    expect(paramsDoneText(t, r)).toBe('Изменено: 2 контрагента; пропущено: 3');
    expect(paramsDoneText(t, { ...r, changed: 5 })).toBe('Изменено: 5 контрагентов; пропущено: 0');
  });
});
