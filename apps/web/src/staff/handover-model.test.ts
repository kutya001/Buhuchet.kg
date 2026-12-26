import type { HandoverPreview } from '@buhuchet/shared';
import { defaultUiTexts } from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import { makeTranslate } from '../l10n/translate';
import {
  contractorSplit,
  emptyChoice,
  handoverRequest,
  missingRows,
  rowNote,
  rowValue,
  setRow,
  toAll,
  visibleRows,
} from './handover-model';

const testT = makeTranslate(defaultUiTexts());

const preview = (x: Partial<HandoverPreview> = {}): HandoverPreview => ({
  contractors: [
    { id: 'a', name: 'ОсОО «Альфа»', archived: false },
    { id: 'b', name: 'ОсОО «Бета»', archived: true },
  ],
  with: { reports: 4, tasks: 1, money: 125_050 },
  reports: 0,
  assignments: 2,
  tasks: 0,
  series: 0,
  projects: 1,
  to: [{ id: 'x', shortName: 'Мээрим' }],
  ...x,
});

describe('окно «Передать дела»', () => {
  it('«Кому всё» заполняет строки; без выбора — ошибка у каждой видимой строки', () => {
    const p = preview();
    expect(visibleRows(p)).toEqual([
      { row: 'contractors', count: 2 },
      { row: 'reports', count: 2 },
      { row: 'projects', count: 1 },
    ]);
    expect(missingRows(p, emptyChoice(p))).toEqual(['contractors', 'reports', 'projects']);
    expect(missingRows(p, toAll(p, 'x'))).toEqual([]);
    expect(rowValue(toAll(p, 'x'), 'contractors')).toBe('x');
  });

  it('контрагенты разным: у строки «разным», не выбранный один — ошибка', () => {
    const p = preview();
    const c = { ...toAll(p, 'x'), contractors: { a: 'x', b: '' } };
    expect(rowValue(c, 'contractors')).toBeNull();
    expect(contractorSplit(c)).toEqual([
      ['x', 1],
      ['', 1],
    ]);
    expect(missingRows(p, c)).toEqual(['contractors']);
    expect(rowValue(setRow(c, 'contractors', 'y'), 'contractors')).toBe('y');
  });

  it('запрос: невыбранные строки — null', () => {
    const p = preview();
    expect(handoverRequest({ version: 3 }, true, { ...toAll(p, 'x'), tasks: '' })).toEqual({
      version: 3,
      block: true,
      contractors: [
        { id: 'a', to: 'x' },
        { id: 'b', to: 'x' },
      ],
      reports: 'x',
      tasks: null,
      projects: 'x',
    });
  });

  it('пояснения строк; денег не видно — без остатка', () => {
    const text = (p: HandoverPreview, row: 'contractors' | 'reports') =>
      rowNote(p, row, testT).replaceAll('\u00a0', ' ');
    expect(text(preview(), 'contractors')).toBe(
      'в архиве 1, с ними незавершённые отчёты 4, задачи 1, остаток на налоги 1 250,50 сом',
    );
    expect(text(preview({ with: { reports: 0, tasks: 0, money: null } }), 'contractors')).toBe(
      'в архиве 1, с ними незавершённые отчёты 0, задачи 0',
    );
    expect(text(preview(), 'reports')).toBe(
      'у чужих контрагентов: незавершённые 0, назначения на будущее 2',
    );
  });
});
