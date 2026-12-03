import { defaultUiTexts } from '@buhuchet/domain';
import type { AssignmentMassOptions } from '@buhuchet/shared';
import { describe, expect, it } from 'vitest';
import { makeTranslate } from '../l10n/translate';
import {
  massAskText,
  massCount,
  massDoneText,
  massPicked,
  massRowNote,
  massSelectable,
  massSummary,
  sinceText,
} from './mass-assign-model';

const t = makeTranslate(defaultUiTexts());

type Row = AssignmentMassOptions['contractors'][number];
type Type = NonNullable<AssignmentMassOptions['type']>;

const row = (over: Partial<Row>): Row => ({
  id: over.id ?? '00000000-0000-4000-8000-000000000001',
  name: 'ОсОО «Альфа»',
  regime: 'ОНР',
  assigned: false,
  why: null,
  help: null,
  singleTaxRate: null,
  gkedFit: false,
  since: null,
  change: null,
  none: false,
  reports: null,
  ...over,
});

const type = (over: Partial<Type> = {}): Type => ({
  code: 'nds',
  name: 'НДС',
  shortName: 'НДС',
  dueText: 'до 20 числа',
  rates: ['12 %'],
  defaultRate: '12 %',
  singleTax: false,
  period: 'M',
  periods: {
    period: 'M',
    current: { periodStart: '2026-10-01', label: 'октябрь 2026' },
    past: [],
  },
  ...over,
});

describe('массовое назначение с периода (доработки 03.12.2026, часть Б, П1; прототип v189)', () => {
  it('«с какого периода» словами — как maSince', () => {
    expect(sinceText(t, 'M', '2026-07-01')).toBe('июля 2026');
    expect(sinceText(t, null, '2026-07-01')).toBe('июля 2026');
    expect(sinceText(t, 'Q', '2026-07-01')).toBe('периода «III квартал 2026»');
    expect(sinceText(t, 'Y', '2025-01-01')).toBe('периода «2025 год»');
  });

  it('отметить можно нового подходящего и того, у кого изменится период', () => {
    expect(massSelectable(row({}))).toBe(true);
    expect(massSelectable(row({ why: 'не подходит' }))).toBe(false);
    expect(massSelectable(row({ assigned: true, since: '2026-09-01' }))).toBe(false);
    expect(massSelectable(row({ assigned: true, since: '2026-09-01', change: '2026-07-01' }))).toBe(
      true,
    );
  });

  it('пояснение строки — как в прототипе', () => {
    const nds = type();
    expect(massRowNote(t, nds, row({ why: 'Вид не подходит' }), false)).toBe('Вид не подходит');
    expect(massRowNote(t, nds, row({}), false)).toBe('ОНР');
    expect(massRowNote(t, type({ singleTax: true }), row({ singleTaxRate: 'ЕНС-04' }), false)).toBe(
      'ОНР · ЕНС-04',
    );
    const has = row({ assigned: true, since: '2026-09-01' });
    expect(massRowNote(t, nds, has, false)).toBe('сдаёт с сентября 2026');
    expect(massRowNote(t, nds, has, true)).toBe('Уже сдаёт с сентября 2026');
    expect(massRowNote(t, type({ periods: null }), has, true)).toBe('сдаёт с сентября 2026');
    // Вид без выбора периода, годовой (внутренняя отчётность): как `maSince` по периоду вида.
    expect(
      massRowNote(t, type({ period: 'Y', periods: null }), { ...has, since: '2026-01-01' }, true),
    ).toBe('сдаёт с периода «2026 год»');
    expect(massRowNote(t, nds, { ...has, none: true }, true)).toBe(
      'сдаёт с сентября 2026; отчёты за прошлые периоды уже есть',
    );
    expect(massRowNote(t, nds, { ...has, change: '2026-07-01' }, true)).toBe(
      'сдаёт с сентября 2026 → с июля 2026',
    );
  });

  it('итог отмеченных, подвал, вопрос и уведомление', () => {
    const a = row({ id: 'a', reports: { n: 5, late: 2, past: 3 } });
    const b = row({ id: 'b', reports: { n: 3, late: 0, past: 1 } });
    const c = row({
      id: 'c',
      assigned: true,
      since: '2026-09-01',
      change: '2026-07-01',
      reports: { n: 2, late: 2, past: 2 },
    });
    const off = row({ id: 'd', why: 'не подходит', reports: { n: 9, late: 9, past: 9 } });
    const p = massPicked([a, b, c, off], new Set(['a', 'c', 'd']));
    // За прошлые периоды — у всех отмеченных, и у нового, и у того, кому меняется период (`nOld`).
    expect(p).toEqual({ add: 1, change: 1, reports: 7, late: 4, past: 5 });
    expect(massSummary(t, type(), p)).toBe(
      'Будет создано отчётов: 7 у 2 контрагентов, из них с прошедшим сроком: 4',
    );
    expect(massSummary(t, type({ periods: null }), p)).toBeNull();
    expect(massSummary(t, type(), massPicked([a], new Set()))).toBeNull();
    expect(massCount(t, p)).toBe('Назначить: 1 · изменить период: 1');
    expect(massCount(t, massPicked([a, b], new Set(['a', 'b'])))).toBe('Назначить: 2');
    expect(massAskText(t, p)).toBe(
      'У 1 контрагента изменится период назначения, будет создано 5 отчётов за прошлые периоды. Продолжить?',
    );
    expect(massDoneText(t, 'НДС', { done: 3, changed: 0, created: 3, past: 0, skipped: 0 })).toBe(
      'НДС: назначен 3 контрагентам',
    );
    expect(massDoneText(t, 'НДС', { done: 1, changed: 1, created: 9, past: 4, skipped: 1 })).toBe(
      'НДС: назначен 1 контрагенту, период изменён у 1; отчётов за прошлые периоды — 4. Пропущено: 1 — вид уже назначен или больше не подходит',
    );
  });
});
