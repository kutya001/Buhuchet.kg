import { defaultUiTexts } from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import { makeTranslate } from '../l10n/translate';
import { archivedReceiptEntries } from './contractor-menu';
import { pauseStart, resumeMonths } from './service-dialogs';
import { impactLines, isPastMonth, type ServiceImpactItem } from './service-impact';

// Прошлый месяц в приостановке и возобновлении (версия 223, П2; прототип modules/svc-period.js) и
// «Поступление денег» архивного (П1).

const month = '2026-12';

describe('месяцы окна «Возобновить обслуживание»', () => {
  it('пауза идёт: прошлый месяц — со следующего за её началом, без права — с идущего', () => {
    const s = { month, periods: [{ from: '2026-01', to: '2026-08' }] };
    expect(pauseStart(s)).toBe('2026-09');
    expect(resumeMonths(s, true)).toEqual({ min: '2026-10', initial: month });
    expect(resumeMonths(s, false)).toEqual({ min: month, initial: month });
  });

  it('возобновление уже запланировано — подставлен его месяц', () => {
    const s = {
      month,
      periods: [
        { from: '2026-01', to: '2026-10' },
        { from: '2027-02', to: null },
      ],
    };
    expect(pauseStart(s)).toBe('2026-11');
    expect(resumeMonths(s, true)).toEqual({ min: '2026-12', initial: '2027-02' });
  });

  it('пауза только запланирована — раньше неё возобновить нельзя', () => {
    const s = { month, periods: [{ from: '2026-01', to: '2027-01' }] };
    expect(resumeMonths(s, true)).toEqual({ min: '2027-03', initial: '2027-03' });
  });

  it('прошлый месяц — раньше идущего; пустое поле — не прошлый', () => {
    expect(isPastMonth('2026-11', month)).toBe(true);
    expect(isPastMonth(month, month)).toBe(false);
    expect(isPastMonth('', month)).toBe(false);
  });
});

describe('«Поступление денег» архивного', () => {
  const t = makeTranslate(defaultUiTexts());
  it('только пока есть неоплаченные налоги, с их суммой', () => {
    const [item] = archivedReceiptEntries(t, 250_000, () => undefined);
    expect(item && 'sub' in item ? item.sub?.replaceAll('\u00a0', ' ') : null).toBe(
      'Неоплаченные налоги 2 500 сом',
    );
    expect(archivedReceiptEntries(t, 0, () => undefined)).toEqual([]);
    expect(archivedReceiptEntries(t, null, () => undefined)).toEqual([]);
  });
});

describe('«Что изменится»: отчёты (версия 223, П2)', () => {
  const item: ServiceImpactItem = {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'ОсОО «Альфа»',
    refusal: null,
    fee: null,
    notRequired: 0,
    restored: 0,
    overdue: 0,
    submitted: [],
  };
  const tr = makeTranslate(defaultUiTexts());

  it('ничего не меняется — строк нет; иначе только ненулевые', () => {
    expect(impactLines(tr, item)).toEqual([]);
    expect(impactLines(tr, { ...item, notRequired: 3, restored: 2, overdue: 1 })).toEqual([
      'Станет «Не требуется»: 3',
      'Будет к сдаче: 2',
      'Из них срок уже прошёл: 1',
    ]);
  });

  it('сданных больше восьми — остальные числом', () => {
    const submitted = Array.from({ length: 10 }, (_, i) => ({
      id: item.id,
      type: `Вид${i}`,
      period: 'M' as const,
      periodStart: '2026-09-01',
      eventDate: null,
    }));
    const [line] = impactLines(tr, { ...item, submitted });
    expect(line).toMatch(/^Останется сданным: Вид0 .*Вид7 .* и ещё 2$/);
    expect(line).not.toContain('Вид8');
  });
});
