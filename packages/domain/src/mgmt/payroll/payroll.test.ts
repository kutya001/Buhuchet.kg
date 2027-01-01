import { describe, expect, it } from 'vitest';
import { formatText, UI_TEXTS, type Translate } from '../../l10n/texts';
import { productionCalendar } from '../../platform-dicts/calendar';
import { payBuild, type PayFacts, type PayResponsible } from './calc';
import { payInMonth, payTimesheetRow, type PayTimesheetCell } from './days';
import {
  PayBalances,
  payTaxDue,
  payWithholdMax,
  type PayOutFact,
  type PaySheetFact,
  type PayWithholdFact,
} from './sheet';
import { payLineHow, payLineTitle, payNumber } from './texts';
import type { PayRow } from './types';
import payroll from './__fixtures__/payroll.json';

/* Сверка с прототипом: эталон пишет packages/domain/scripts/oracle-payroll.mjs. */

interface Golden {
  holidays: string[];
  cases: {
    name: string;
    facts: Omit<PayFacts, 'calendar' | 'responsible'> & { responsible: [string, PayResponsible][] };
    rows: (Omit<PayRow, 'name' | 'post' | 'lines' | 'base' | 'wageForTax'> & {
      lines: { title: string; how: string; sum: number }[];
    })[];
    timesheet: { personId: string; cells: string[]; days: number; hours: number }[];
  }[];
  balances: {
    sheets: PaySheetFact<Pick<PayRow, 'personId' | 'net' | 'soc' | 'tax' | 'firm' | 'top'>>[];
    outs: PayOutFact[];
    payments: { month: string; kind: 'soc' | 'tax'; sum: number }[];
    withheld: PayWithholdFact[];
    rows: {
      month: string;
      personId: string;
      left: number;
      over: number;
      max: number;
      advance: number;
    }[];
    balance: { day: string; people: [string, number][] }[];
    tax: unknown[];
  };
}

const golden = payroll as unknown as Golden;
const t: Translate = (key, params) => formatText(UI_TEXTS[key].ru, params);
// Нерабочие дни прототипа целиком: выходные календарь знает сам, рабочих суббот в этих месяцах нет.
const calendar = productionCalendar(
  golden.holidays.map((day) => ({ day, kind: 'holiday' as const, name: 'нерабочий' })),
);

const cellText = (c: PayTimesheetCell): string => {
  if (c.kind === 'none') return '';
  if (c.kind === 'off') return 'В';
  if (c.kind === 'absence') return { vac: 'О', sick: 'Б', free: 'БС' }[c.absence];
  return payNumber(c.hours);
};

describe.each(golden.cases)('$name', (c) => {
  const people = c.facts.people;
  const facts: PayFacts = {
    ...c.facts,
    calendar,
    responsible: new Map(c.facts.responsible),
  };

  it('начислено, строки «Как посчитано», взносы, налог и отчёты — как в прототипе', () => {
    expect(
      payBuild(facts).map(({ name: _n, post: _p, base: _b, wageForTax: _w, lines, ...r }) => ({
        ...r,
        lines: lines.map((l) => ({
          title: payLineTitle(l, t),
          how: payLineHow(l, t),
          sum: l.sum,
        })),
      })),
    ).toEqual(c.rows);
  });

  it('табель — как в прототипе', () => {
    expect(
      people
        .filter((p) => payInMonth(p, facts.month))
        .map((p) => {
          const x = payTimesheetRow(p, calendar, facts.month);
          return { personId: p.id, cells: x.cells.map(cellText), days: x.days, hours: x.hours };
        }),
    ).toEqual(c.timesheet);
  });
});

describe('остатки, налог и взносы', () => {
  const b = golden.balances;
  const balances = new PayBalances(b.sheets, b.outs, b.withheld);

  it('осталось, выдано лишнего, можно удержать, аванс — как в прототипе', () => {
    expect(
      b.rows.map(({ month, personId }) => {
        const row = b.sheets
          .find((s) => s.month === month)!
          .rows.find((r) => r.personId === personId)!;
        const left = balances.left(row, month);
        const withheld = balances.withheld(personId, month);
        return {
          month,
          personId,
          left,
          over: balances.excess(personId, month),
          max: payWithholdMax({ net: row.net, withheld, left, excess: Infinity }),
          advance: balances.paid(personId, month, 'adv') + withheld,
        };
      }),
    ).toEqual(b.rows);
  });

  it('долг перед сотрудником на дату — как в прототипе', () => {
    for (const { day, people } of b.balance)
      for (const [id, sum] of people)
        expect([day, id, balances.balance(id, day)]).toEqual([day, id, sum]);
  });

  it('взносы и налог к уплате — как в прототипе', () => {
    expect(payTaxDue(b.sheets, b.outs, [], b.payments, calendar)).toEqual(b.tax);
  });
});
