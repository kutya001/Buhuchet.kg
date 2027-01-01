import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { formatText, UI_TEXTS, type Translate } from '../../l10n/texts';
import { productionCalendar } from '../../platform-dicts/calendar';
import { payBuild, type PayFacts, type PayResponsible } from './calc';
import { payInMonth, payTimesheetRow, type PayTimesheetCell } from './days';
import { PayBalances, payTaxDue, type PayOutFact, type PaySheetFact } from './sheet';
import { payLineHow, payLineTitle, payNumber } from './texts';
import type { PayPerson, PayRow } from './types';

/* Сверка с прототипом: эталон пишет packages/domain/scripts/oracle-payroll.mjs. */

interface Golden {
  holidays: string[];
  cases: {
    name: string;
    facts: Omit<PayFacts, 'calendar' | 'responsible'> & { responsible: [string, PayResponsible][] };
    rows: (Pick<PayRow, 'personId' | 'kind' | 'gross' | 'reports' | 'noContract'> & {
      lines: { title: string; how: string; sum: number }[];
    })[];
    timesheet: { personId: string; cells: string[]; days: number; hours: number }[];
  }[];
  balances: {
    sheets: PaySheetFact<Pick<PayRow, 'personId' | 'net' | 'soc' | 'tax' | 'firm' | 'top'>>[];
    outs: PayOutFact[];
    payments: { month: string; kind: 'soc' | 'tax'; sum: number }[];
    balance: { day: string; people: [string, number][] }[];
    tax: unknown[];
  };
}

const golden = JSON.parse(
  readFileSync(new URL('./__fixtures__/payroll.json', import.meta.url), 'utf8'),
) as Golden;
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
  const people = c.facts.people.map(
    (p): PayPerson => ({
      ...p,
      terms: p.terms.map((x) => ({ ...x, noAvg: false })),
      yearBefore: { avg: 0, base: 0, top: 0 },
    }),
  );
  const facts: PayFacts = {
    ...c.facts,
    people,
    calendar,
    responsible: new Map(c.facts.responsible),
  };

  it('начислено, строки «Как посчитано» и отчёты — как в прототипе', () => {
    const rows = payBuild(facts);
    expect(
      rows.map((r) => ({
        personId: r.personId,
        kind: r.kind,
        lines: r.lines.map((l) => ({
          title: payLineTitle(l, t),
          how: payLineHow(l, t),
          sum: l.sum,
        })),
        gross: r.gross,
        reports: r.reports,
        noContract: r.noContract,
      })),
    ).toEqual(
      c.rows.map(({ personId, kind, lines, gross, reports, noContract }) => ({
        personId,
        kind,
        lines,
        gross,
        reports,
        noContract,
      })),
    );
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
  const balances = new PayBalances(b.sheets, b.outs);

  it('долг перед сотрудником на дату — как в прототипе', () => {
    for (const { day, people } of b.balance)
      for (const [id, sum] of people) expect([day, id, balances.balance(id, day)]).toEqual([day, id, sum]);
  });

  it('взносы и налог к уплате — как в прототипе', () => {
    expect(payTaxDue(b.sheets, b.outs, [], b.payments, calendar)).toEqual(b.tax);
  });
});
