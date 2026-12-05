import { defaultUiTexts } from '@buhuchet/domain';
import type { ReportDropCounts } from '@buhuchet/shared';
import { describe, expect, it } from 'vitest';
import { makeTranslate } from '../l10n/translate';
import { dropByType, dropKept, droppedText, dropShown } from './report-drop';

// Блок «Что сделать с уже созданными отчётами» (доработки 05.12.2026, прототип v193 `pkDropBox`, `pkByT`,
// `pkDelTxt`; docs/deviations.md п. О-144).
describe('снятие отчёта: уже созданные отчёты', () => {
  const t = makeTranslate(defaultUiTexts());
  const names: Record<string, string> = { nds: 'НДС', soc: 'Соцфонд' };
  const name = (code: string) => names[code] ?? code;
  const counts: ReportDropCounts = {
    cur: 3,
    past: 1,
    keepCur: 2,
    keepPast: 4,
    byType: [
      { code: 'nds', cur: 2, past: 0 },
      { code: 'soc', cur: 1, past: 1 },
    ],
  };

  it('«Остаются N» — только по отмеченным галочкам', () => {
    expect(dropKept(counts, { cur: true, past: false })).toBe(2);
    expect(dropKept(counts, { cur: true, past: true })).toBe(6);
    expect(dropKept(counts, { cur: false, past: false })).toBe(0);
  });

  it('галочка, которой нет на экране (N = 0), не уходит отмеченной', () => {
    expect(dropShown(counts, { cur: true, past: true })).toEqual({ cur: true, past: true });
    expect(dropShown({ ...counts, cur: 0 }, { cur: true, past: false })).toEqual({
      cur: false,
      past: false,
    });
    expect(dropShown(null, { cur: true, past: true })).toEqual({ cur: false, past: false });
  });

  it('разбивка по видам — когда снимается несколько видов, без видов с нулём', () => {
    expect(dropByType(counts, 'cur', name, t)).toBe('НДС — 2, Соцфонд — 1');
    expect(dropByType(counts, 'past', name, t)).toBe('Соцфонд — 1');
    expect(
      dropByType({ ...counts, byType: [{ code: 'nds', cur: 3, past: 1 }] }, 'cur', name, t),
    ).toBe('');
  });

  it('итог в уведомлении: сколько удалено и из них за прошлые периоды; ничего — пусто', () => {
    expect(droppedText(t, 3, 1)).toBe('удалено отчётов «К сдаче»: 3, из них за прошлые периоды: 1');
    expect(droppedText(t, 2, 0)).toBe('удалено отчётов «К сдаче»: 2');
    expect(droppedText(t, 0, 0)).toBe('');
  });
});
