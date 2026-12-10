import { defaultUiTexts } from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import { makeTranslate } from '../l10n/translate';
import {
  CONTRACTOR_DEFAULT_SORT,
  CONTRACTOR_DEFAULT_VISIBLE,
  contractorColumns,
  DEBTORS_DEFAULT_SORT,
  DEBTORS_DEFAULT_VISIBLE,
} from './contractor-columns';

// Вкладка «Должники» (прототип v139 modules/contractors.js, `SHOW['cps-debtors']` и `sort` в `renderCps`).

const t = makeTranslate(defaultUiTexts());

describe('столбцы вкладки «Должники» (прототип v139)', () => {
  const keys = contractorColumns(t, { fee: true, kpi: true }).map((c) => c.key);

  it('по умолчанию — название, долг, ответственный, просрочка и обслуживание; ИНН и режима нет', () => {
    expect(DEBTORS_DEFAULT_VISIBLE).toEqual(['name', 'debt', 'responsible', 'overdue', 'service']);
    // Каждый столбец есть в списке — иначе вкладка открылась бы без него.
    for (const key of DEBTORS_DEFAULT_VISIBLE) expect(keys).toContain(key);
    expect(DEBTORS_DEFAULT_VISIBLE).not.toContain('inn');
    expect(DEBTORS_DEFAULT_VISIBLE).not.toContain('regime');
  });

  it('сверху — самый большой долг; у остальных вкладок порядок прежний', () => {
    expect(DEBTORS_DEFAULT_SORT).toEqual({ key: 'debt', dir: 'desc' });
    expect(keys).toContain(DEBTORS_DEFAULT_SORT.key);
    expect(CONTRACTOR_DEFAULT_SORT).toEqual({ key: 'createdAt', dir: 'desc' });
    expect(CONTRACTOR_DEFAULT_VISIBLE).not.toContain('debt');
  });

  it('столбец долга есть только с правом видеть плату за обслуживание', () => {
    expect(contractorColumns(t, { fee: false, kpi: true }).map((c) => c.key)).not.toContain('debt');
  });
});

describe('«Свободный остаток» (аудит 06.12, Н-98; прототип cpCols `free`)', () => {
  it('только при «Учёте оплаты налогов» и праве на деньги, скрыт по умолчанию', () => {
    const keys = (free: boolean) =>
      contractorColumns(t, { fee: false, kpi: false, free }).map((c) => c.key);
    expect(keys(true)).toContain('free');
    expect(keys(false)).not.toContain('free');
    expect(CONTRACTOR_DEFAULT_VISIBLE).not.toContain('free');
  });

  it('пусто, когда сервер значения не дал (контрагент вне области денег)', () => {
    const col = contractorColumns(t, { fee: false, kpi: false, free: true }).find(
      (c) => c.key === 'free',
    )!;
    expect(col.text({ free: null } as never)).toBe('');
    expect(col.text({ free: 125050 } as never)).toMatch(/^1\s250,50$/);
  });
});

describe('«Долг за обслуживание» с досчитанным задним числом (доработки 10.12.2026, блок 2, пункт 6)', () => {
  const col = contractorColumns(t, { fee: true, kpi: false }).find((c) => c.key === 'debt')!;
  const cell = (r: { feeDebt: number | null; feeSoon: number | null }) =>
    col.cell!(r as never) as { props: Record<string, unknown> };

  it('сумма — просроченное вместе с досчитанным до срока', () => {
    expect(col.text({ feeDebt: 100_000, feeSoon: 50_000 } as never)).toMatch(/^1\s500,00$/);
    expect(col.text({ feeDebt: null, feeSoon: null } as never)).toMatch(/^0,00$/);
  });

  it('только досчитанное до срока — не красное, с меткой «срок не наступил»; есть просроченное — красное', () => {
    const soon = cell({ feeDebt: 0, feeSoon: 500_000 });
    expect(soon.props['data-fee-soon']).toBe('');
    expect(String(soon.props.className ?? '')).not.toContain('text-danger');
    const over = cell({ feeDebt: 100_000, feeSoon: 500_000 });
    expect(String(over.props.className)).toContain('text-danger');
    expect(over.props['data-fee-soon']).toBeUndefined();
  });
});
