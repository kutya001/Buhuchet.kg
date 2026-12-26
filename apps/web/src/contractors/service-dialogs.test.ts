import { defaultUiTexts } from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import { makeTranslate } from '../l10n/translate';
import { archivedReceiptEntries } from './contractor-menu';
import { pauseStart, resumeMonths } from './service-dialogs';
import { isPastMonth } from './service-impact';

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
