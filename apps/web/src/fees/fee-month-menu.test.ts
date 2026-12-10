import { defaultUiTexts } from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import { servicePeriodsText } from '../contractors/service-periods-text';
import { makeTranslate } from '../l10n/translate';
import { feeMonthMenuItems, feeOffDoneText } from './fee-month-dialogs';

// Меню «…» месяца во вкладке «Обслуживание» и сообщения окон (доработки 10.12.2026, блок 3; прототип v202
// modules/fee-month.js `feeMonMenu`, `feeOffDlg`).

const t = makeTranslate(defaultUiTexts());
const rights = {
  canOff: true,
  canOwn: true,
  offList: [{ month: '2026-09', off: false, own: false }],
};
const month = (over: { mark?: 'off' | 'own' | null; ownOk?: boolean } = {}) => ({
  month: '2026-09',
  mark: null,
  ownOk: true,
  ...over,
});
const labels = (f: Parameters<typeof feeMonthMenuItems>[1], m: ReturnType<typeof month>) =>
  feeMonthMenuItems(t, f, m).map((x) => x.label);

describe('меню месяца', () => {
  it('обычный месяц: «Без обслуживания в этом месяце» с пояснением и «Своя сумма за этот месяц»', () => {
    const items = feeMonthMenuItems(t, rights, month());
    expect(items.map((x) => [x.label, x.sub ?? null, x.action])).toEqual([
      [
        'Без обслуживания в этом месяце',
        'нет начисления, отчётов и задач месяца',
        { kind: 'off', month: '2026-09', on: true },
      ],
      ['Своя сумма за этот месяц', null, { kind: 'own', month: '2026-09', rate: false }],
    ]);
  });

  it('месяц без обслуживания — «Вернуть обслуживание»; со своей суммой — «Изменить свою сумму» и «Вернуть сумму по ставке»', () => {
    expect(labels(rights, month({ mark: 'off', ownOk: false }))).toEqual([
      'Вернуть обслуживание за этот месяц',
    ]);
    expect(labels(rights, month({ mark: 'own' }))).toEqual([
      'Без обслуживания в этом месяце',
      'Изменить свою сумму',
      'Вернуть сумму по ставке',
    ]);
  });

  it('права: без «Приостанавливать контрагентов» — только своя сумма; без «Менять журнал тарифов» — пусто (сообщение о правах)', () => {
    expect(labels({ ...rights, canOff: false }, month())).toEqual(['Своя сумма за этот месяц']);
    expect(
      labels({ canOff: false, canOwn: false, offList: null }, month({ ownOk: false, mark: 'own' })),
    ).toEqual([]);
  });

  it('месяц вне окна «Месяцы без обслуживания» (внутри приостановки) — без пункта «Без обслуживания»', () => {
    expect(labels({ ...rights, offList: [] }, month())).toEqual(['Своя сумма за этот месяц']);
  });

  it('сообщение после «Сохранить»: месяц и отчёты', () => {
    const saved = (o: Partial<Parameters<typeof feeOffDoneText>[3] & object>) => ({
      changed: 1,
      notRequired: 0,
      cancelled: 0,
      restored: 0,
      debtDelta: 0,
      reports: [],
      ...o,
    });
    expect(feeOffDoneText(t, '2026-09', true, saved({ notRequired: 2 }))).toBe(
      'сентябрь 2026 — без обслуживания, отчётов «Не требуется»: 2',
    );
    expect(feeOffDoneText(t, '2026-09', true, saved({}))).toBe('сентябрь 2026 — без обслуживания');
    expect(feeOffDoneText(t, '2026-09', false, saved({ restored: 1 }))).toBe(
      'Обслуживание за сентябрь 2026 возвращено, отчётов к сдаче: 1',
    );
    expect(feeOffDoneText(t, '2026-09', false, saved({ changed: 0 }))).toBe(
      'Ничего не изменилось: месяц уже в этом состоянии',
    );
  });

  it('периоды обслуживания с месяцами без обслуживания (прототип v202 `periodsText`)', () => {
    expect(servicePeriodsText(t, { periodsText: '07.2026–…', offMonths: [] })).toBe('07.2026–…');
    expect(
      servicePeriodsText(t, { periodsText: '07.2026–…', offMonths: ['2026-09', '2027-01'] }),
    ).toBe('07.2026–…; без обслуживания: 09.2026, 01.2027');
  });
});
