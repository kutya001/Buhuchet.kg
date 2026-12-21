import { defaultUiTexts } from '@buhuchet/domain';
import type { ContractorRow } from '@buhuchet/shared';
import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { makeTranslate } from '../l10n/translate';
import {
  CONTRACTOR_DEFAULT_SORT,
  CONTRACTOR_DEFAULT_VISIBLE,
  contractorColumns,
  DEBTORS_DEFAULT_SORT,
  DEBTORS_DEFAULT_VISIBLE,
  feeSetOk,
  withColumnShown,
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

describe('«Стоимость обслуживания» в списке (доработки 10.12.2026, блок 1, пункты 1–2; прототип v202 `cpCols`, `feeSetOk`)', () => {
  const row = (patch: Partial<ContractorRow>) =>
    ({
      id: 'cp-1',
      kind: 'regular',
      serviceStatus: 'active',
      tariff: null,
      ...patch,
    }) as ContractorRow;
  const cellHtml = (o: { setRate?: (id: string) => void }, r: ContractorRow) => {
    const fee = contractorColumns(t, { fee: true, kpi: false, ...o }).find((c) => c.key === 'fee')!;
    return renderToStaticMarkup(createElement(Fragment, null, fee.cell!(r)));
  };
  const setRate = () => undefined;

  it('без ставки — ссылка «Указать», со ставкой — сама сумма; на телефоне ссылка и при пустом значении', () => {
    const fee = contractorColumns(t, { fee: true, kpi: false, setRate }).find(
      (c) => c.key === 'fee',
    )!;
    expect(fee.emptyCell).toBe(true);
    const none = cellHtml({ setRate }, row({}));
    expect(none).toContain('data-fee-set="cp-1"');
    expect(none).toContain('>Указать</button>');
    expect(none).toContain('title="Указать стоимость обслуживания"');
    const rate = cellHtml(
      { setRate },
      row({ tariff: { amount: 500_000, period: 'M', from: '2000-01' } }),
    );
    expect(rate).toContain('title="Изменить стоимость обслуживания"');
    expect(rate.replace(/\u00a0/g, ' ')).toMatch(/5 000,00 .*\/ мес/);
    expect(rate).not.toContain(' с ');
  });

  it('будущая ставка — с месяцем: «/ год с января 2999»', () => {
    const html = cellHtml(
      { setRate },
      row({ tariff: { amount: 6_000_000, period: 'Y', from: '2999-01' } }),
    ).replace(/\u00a0/g, ' ');
    expect(html).toContain('/ год с января 2999');
  });

  it('у разового, у архивного и без права «Менять журнал тарифов» — без ссылки', () => {
    expect(cellHtml({ setRate }, row({ kind: 'oneoff' }))).not.toContain('data-fee-set');
    expect(cellHtml({ setRate }, row({ serviceStatus: 'archived' }))).not.toContain('data-fee-set');
    const plain = cellHtml({}, row({ tariff: { amount: 500_000, period: 'M', from: '2000-01' } }));
    expect(plain).not.toContain('<button');
    expect(plain.replace(/\u00a0/g, ' ')).toContain('5 000,00');
    expect(cellHtml({}, row({}))).toContain('—');
  });

  it('«Ставка указана» — скрытый столбец для фильтра плашки; без права «Видеть плату» его нет', () => {
    const keys = contractorColumns(t, { fee: true, kpi: false }).map((c) => c.key);
    expect(keys).toContain('feeSet');
    expect(CONTRACTOR_DEFAULT_VISIBLE).not.toContain('feeSet');
    expect(CONTRACTOR_DEFAULT_VISIBLE).not.toContain('fee');
    expect(contractorColumns(t, { fee: false, kpi: false }).map((c) => c.key)).not.toContain(
      'feeSet',
    );
    const feeSet = contractorColumns(t, { fee: true, kpi: false }).find((c) => c.key === 'feeSet')!;
    expect(feeSet.text(row({}))).toBe('Нет');
    expect(feeSet.text(row({ kind: 'oneoff' }))).toBe('Разовый');
    expect(feeSet.text(row({ tariff: { amount: 0, period: 'M', from: '2000-01' } }))).toBe('Да');
  });

  it('плашка показывает скрытый столбец: в виде списка он становится видимым, видимый — без сохранения', () => {
    expect(withColumnShown({}, CONTRACTOR_DEFAULT_VISIBLE, 'fee')).toEqual({
      shown: ['fee'],
      hidden: [],
    });
    expect(
      withColumnShown(
        { hidden: ['fee', 'inn'], shown: ['name'] },
        CONTRACTOR_DEFAULT_VISIBLE,
        'fee',
      ),
    ).toEqual({ hidden: ['inn'], shown: ['name', 'fee'] });
    expect(withColumnShown({ shown: ['fee'] }, CONTRACTOR_DEFAULT_VISIBLE, 'fee')).toBeNull();
  });
});

describe('ссылка на окно ставки в списке (доработки 10.12.2026, блок 1, пункт 1; прототип `feeSetOk`)', () => {
  it('нужны функция «Плата за обслуживание», «Видеть плату» и «Менять журнал тарифов»; без журнала — текст', () => {
    const can =
      (...ps: string[]) =>
      (p: string) =>
        ps.includes(p);
    expect(feeSetOk(true, can('fee', 'tariff'))).toBe(true);
    // «Видеть плату» без «Менять журнал тарифов» — сумма видна обычным текстом, ссылки нет.
    expect(feeSetOk(true, can('fee'))).toBe(false);
    expect(feeSetOk(true, can('tariff'))).toBe(false);
    expect(feeSetOk(false, can('fee', 'tariff'))).toBe(false);
  });
});

describe('аудит полей (доработки 20.12.2026, П5; прототип v214 cpCols `size` … `tgcp`)', () => {
  const AUDIT = ['bizSize', 'reportsAll', 'openReports', 'reportsDone', 'nextDue'];
  const OPTIONAL = ['tasksOpen', 'projectsCount', 'filesCount', 'pageOn', 'telegramOn'];
  const keys = (audit?: { tasks: boolean; projects: boolean; files: boolean; page: boolean }) =>
    contractorColumns(t, { fee: false, kpi: false, audit }).map((c) => c.key);

  it('счётчики отчётов и размер бизнеса — всегда, после «Видов отчётов»; все скрыты по умолчанию', () => {
    const all = keys();
    const at = all.indexOf('reportTypes');
    expect(all.slice(at + 1, at + 1 + AUDIT.length)).toEqual(AUDIT);
    for (const key of [...AUDIT, ...OPTIONAL])
      expect(CONTRACTOR_DEFAULT_VISIBLE).not.toContain(key);
  });

  it('задачи, проекты, файлы, страница и Telegram — только при своих функциях и правах', () => {
    for (const key of OPTIONAL) expect(keys()).not.toContain(key);
    const on = keys({ tasks: true, projects: true, files: true, page: true });
    for (const key of OPTIONAL) expect(on).toContain(key);
    const onlyTasks = keys({ tasks: true, projects: false, files: false, page: false });
    expect(onlyTasks).toContain('tasksOpen');
    expect(onlyTasks).not.toContain('filesCount');
    expect(onlyTasks).not.toContain('pageOn');
  });

  it('тексты ячеек: размер, дата срока, «Включена / Выключена», «Подключён / Нет»', () => {
    const cols = contractorColumns(t, {
      fee: false,
      kpi: false,
      audit: { tasks: true, projects: true, files: true, page: true },
    });
    const text = (key: string, r: Partial<ContractorRow>) =>
      cols.find((c) => c.key === key)!.text(r as ContractorRow);
    expect(text('bizSize', { bizSize: 'medium' })).toBe('Средний');
    expect(text('nextDue', { nextDue: '2026-10-22' })).toBe('22.10.2026');
    expect(text('nextDue', { nextDue: null })).toBe('');
    expect(text('pageOn', { pageOn: true })).toBe('Включена');
    expect(text('pageOn', { pageOn: false })).toBe('Выключена');
    expect(text('telegramOn', { telegramOn: true })).toBe('Подключён');
    expect(text('telegramOn', { telegramOn: false })).toBe('Нет');
    expect(text('filesCount', { filesCount: null })).toBe('0');
  });

  it('«Примечание» — всегда, после «Telegram», скрыто по умолчанию; в ячейке — текст примечания', () => {
    expect(keys()).toContain('note');
    const on = keys({ tasks: true, projects: true, files: true, page: true });
    expect(on.indexOf('note')).toBe(on.indexOf('telegramOn') + 1);
    expect(CONTRACTOR_DEFAULT_VISIBLE).not.toContain('note');
    const col = contractorColumns(t, { fee: false, kpi: false }).find((c) => c.key === 'note')!;
    expect(col.label).toBe('Примечание');
    expect(col.text({ note: 'Звонить после 14:00' } as ContractorRow)).toBe('Звонить после 14:00');
  });
});
