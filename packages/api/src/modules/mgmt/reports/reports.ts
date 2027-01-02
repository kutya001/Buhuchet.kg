import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  exportFirmContractors,
  exportFirmState,
  firmBalanceRecords,
  firmBalanceReport,
  firmCashDaysReport,
  firmCashReport,
  firmContractorSummary,
  firmContractorValues,
  firmPlanReport,
  firmProfitReport,
  firmReportEntries,
  firmReportInfo,
  firmStateReport,
  firmStateValues,
  listFirmContractors,
  listFirmState,
  saveFirmPlan,
  type Tx,
} from '@buhuchet/db';
import {
  formatDateRu,
  lastDayOf,
  monthLabel,
  STATE_HAS,
  sumOf,
  weekdayMondayFirst,
  type ListColumnType,
  type UiTextKey,
} from '@buhuchet/domain';
import {
  ListExportParams,
  ListQueryParams,
  ListValues,
  ListValuesQuery,
  MgmtBalanceRecords,
  MgmtBalanceRecordsQuery,
  MgmtBalanceReport,
  MgmtCashDays,
  MgmtCashReport,
  MgmtContractorList,
  MgmtContractorSummary,
  MgmtEntries,
  MgmtEntriesQuery,
  MgmtMonthQuery,
  MgmtPeriodQuery,
  MgmtPlanReport,
  MgmtPlanSave,
  MgmtProfitReport,
  MgmtReportInfo,
  MgmtStateList,
  MgmtStateReport,
  MgmtTableExportQuery,
  MgmtYearQuery,
} from '@buhuchet/shared';
import type { z } from 'zod';
import type { ApiDeps } from '../../../deps';
import type { AppEnv } from '../../../env';
import { listQueryOf, listQueryResponses } from '../../../errors';
import {
  exportRateResponses,
  withExportSlot,
  xlsxContent,
  xlsxResponse,
} from '../../../lists/export';
import type { XlsxCell } from '../../../lists/xlsx';
import { requirePermission } from '../../../middleware/access';
import { body, denied, inMgmt, json, savedResponses, type MgmtView } from './common';

/*
 * «Отчёты» (доработки 01.01.2027, П12, М1–М7; прототип v229 modules/mgmt-rep.js): прибыль, движение денег, что
 * есть и что должны, по контрагентам, план расходов. Стоимость работы сотрудника — только с «Видеть зарплату
 * всех»: без него её нет ни в ответе, ни в Excel.
 */

const tags = ['mgmt'];
const maView = requirePermission('maView');
const canExport = requirePermission('export');
const bad = { 400: savedResponses[400] } as const;

export const reportInfoRoute = createRoute({
  method: 'get',
  path: '/mgmt/reports/info',
  tags,
  summary: 'Отчёты: какие месяцы есть в учёте',
  middleware: [maView] as const,
  responses: {
    200: { description: 'Месяцы учёта, последние первыми', content: json(MgmtReportInfo) },
    ...denied,
  },
});
export const reportInfoHandler =
  (deps: ApiDeps): RouteHandler<typeof reportInfoRoute, AppEnv> =>
  async (c) =>
    c.json(await inMgmt(deps, c, (tx, v) => firmReportInfo(tx, v)), 200);

export const profitRoute = createRoute({
  method: 'get',
  path: '/mgmt/reports/profit',
  tags,
  summary: '«Прибыль» года по месяцам',
  middleware: [maView] as const,
  request: { query: MgmtYearQuery },
  responses: {
    200: { description: 'Доходы, расходы, прибыль', content: json(MgmtProfitReport) },
    ...bad,
    ...denied,
  },
});
export const profitHandler =
  (deps: ApiDeps): RouteHandler<typeof profitRoute, AppEnv> =>
  async (c) => {
    const { year } = c.req.valid('query');
    return c.json(await inMgmt(deps, c, (tx, v) => firmProfitReport(tx, { ...v, year })), 200);
  };

export const cashRoute = createRoute({
  method: 'get',
  path: '/mgmt/reports/cash',
  tags,
  summary: '«Движение денег» года по месяцам',
  middleware: [maView] as const,
  request: { query: MgmtYearQuery },
  responses: {
    200: { description: 'Было, пришло, ушло, стало', content: json(MgmtCashReport) },
    ...bad,
    ...denied,
  },
});
export const cashHandler =
  (deps: ApiDeps): RouteHandler<typeof cashRoute, AppEnv> =>
  async (c) => {
    const { year } = c.req.valid('query');
    return c.json(await inMgmt(deps, c, (tx, v) => firmCashReport(tx, { ...v, year })), 200);
  };

export const cashDaysRoute = createRoute({
  method: 'get',
  path: '/mgmt/reports/cash/days',
  tags,
  summary: '«Движение денег» месяца по дням',
  middleware: [maView] as const,
  request: { query: MgmtMonthQuery },
  responses: {
    200: { description: 'Было, пришло, ушло, стало по дням', content: json(MgmtCashDays) },
    ...bad,
    ...denied,
  },
});
export const cashDaysHandler =
  (deps: ApiDeps): RouteHandler<typeof cashDaysRoute, AppEnv> =>
  async (c) => {
    const { month } = c.req.valid('query');
    return c.json(await inMgmt(deps, c, (tx, v) => firmCashDaysReport(tx, { ...v, month })), 200);
  };

export const balanceRoute = createRoute({
  method: 'get',
  path: '/mgmt/reports/balance',
  tags,
  summary: '«Баланс» года: активы, обязательства и капитал на конец каждого месяца',
  middleware: [maView] as const,
  request: { query: MgmtYearQuery },
  responses: {
    200: { description: 'Строки баланса по месяцам', content: json(MgmtBalanceReport) },
    ...bad,
    ...denied,
  },
});
export const balanceHandler =
  (deps: ApiDeps): RouteHandler<typeof balanceRoute, AppEnv> =>
  async (c) => {
    const { year } = c.req.valid('query');
    return c.json(await inMgmt(deps, c, (tx, v) => firmBalanceReport(tx, { ...v, year })), 200);
  };

export const balanceRecordsRoute = createRoute({
  method: 'get',
  path: '/mgmt/reports/balance/records',
  tags,
  summary: 'Записи, из которых сложилась строка «Баланса»',
  middleware: [maView] as const,
  request: { query: MgmtBalanceRecordsQuery },
  responses: {
    200: { description: 'Записи строки', content: json(MgmtBalanceRecords) },
    ...bad,
    ...denied,
  },
});
export const balanceRecordsHandler =
  (deps: ApiDeps): RouteHandler<typeof balanceRecordsRoute, AppEnv> =>
  async (c) => {
    const query = c.req.valid('query');
    return c.json(
      { items: await inMgmt(deps, c, (tx, v) => firmBalanceRecords(tx, { ...v, ...query })) },
      200,
    );
  };

export const stateRoute = createRoute({
  method: 'get',
  path: '/mgmt/reports/state',
  tags,
  summary: '«Что есть и что должны» на сегодня',
  middleware: [maView] as const,
  responses: {
    200: { description: 'Деньги, долги и остаток', content: json(MgmtStateReport) },
    ...denied,
  },
});
export const stateHandler =
  (deps: ApiDeps): RouteHandler<typeof stateRoute, AppEnv> =>
  async (c) =>
    c.json(await inMgmt(deps, c, (tx, v) => firmStateReport(tx, v)), 200);

export const stateListRoute = createRoute({
  method: 'get',
  path: '/mgmt/reports/state/records',
  tags,
  summary: '«Что есть и что должны»: все записи, страница списка',
  middleware: [maView] as const,
  request: { query: ListQueryParams },
  responses: {
    200: { description: 'Страница списка', content: json(MgmtStateList) },
    ...listQueryResponses,
    ...denied,
  },
});
export const stateListHandler =
  (deps: ApiDeps): RouteHandler<typeof stateListRoute, AppEnv> =>
  async (c) => {
    const query = listQueryOf(c.req.valid('query'));
    const { rows, ...page } = await inMgmt(deps, c, (tx, v) => listFirmState(tx, v, query));
    return c.json({ ...page, items: rows }, 200);
  };

export const stateValuesRoute = createRoute({
  method: 'get',
  path: '/mgmt/reports/state/records/values',
  tags,
  summary: '«Что есть и что должны»: значения столбца для фильтра',
  middleware: [maView] as const,
  request: { query: ListValuesQuery },
  responses: {
    200: { description: 'Значения столбца', content: json(ListValues) },
    ...listQueryResponses,
    ...denied,
  },
});
export const stateValuesHandler =
  (deps: ApiDeps): RouteHandler<typeof stateValuesRoute, AppEnv> =>
  async (c) => {
    const { col, q } = c.req.valid('query');
    return c.json(await inMgmt(deps, c, (tx, v) => firmStateValues(tx, v, col, q)), 200);
  };

export const stateExportRoute = createRoute({
  method: 'get',
  path: '/mgmt/reports/state/records/export',
  tags,
  summary: '«Что есть и что должны»: записи в Excel',
  middleware: [maView, canExport] as const,
  request: { query: ListExportParams },
  responses: {
    200: { description: 'Файл Excel', content: xlsxContent },
    ...listQueryResponses,
    ...exportRateResponses,
    ...denied,
  },
});
export const stateExportHandler =
  (deps: ApiDeps): RouteHandler<typeof stateExportRoute, AppEnv> =>
  async (c) => {
    const params = c.req.valid('query');
    const query = listQueryOf(params);
    const keys = [...new Set(params.cols.split(','))];
    return withExportSlot(deps, c.get('session')!.userId, async () => {
      const out = await inMgmt(
        deps,
        c,
        async (tx, v) => ({ ...(await exportFirmState(tx, v, query, keys)), t: v.raw }),
        'export',
      );
      return xlsxResponse(c, { ...out, title: out.t('mar.rep.state'), today: deps.clock.now() });
    });
  };

export const entriesRoute = createRoute({
  method: 'get',
  path: '/mgmt/reports/entries',
  tags,
  summary: 'Записи, из которых сложилась цифра отчёта',
  middleware: [maView] as const,
  request: { query: MgmtEntriesQuery },
  responses: {
    200: { description: 'Записи строки', content: json(MgmtEntries) },
    ...bad,
    ...denied,
  },
});
export const entriesHandler =
  (deps: ApiDeps): RouteHandler<typeof entriesRoute, AppEnv> =>
  async (c) => {
    const query = c.req.valid('query');
    return c.json(
      {
        items: await inMgmt(deps, c, (tx, v) => firmReportEntries(tx, { ...v, ...query })),
      },
      200,
    );
  };

export const contractorSummaryRoute = createRoute({
  method: 'get',
  path: '/mgmt/reports/contractors/summary',
  tags,
  summary: '«По контрагентам»: итоги периода',
  middleware: [maView] as const,
  request: { query: MgmtPeriodQuery },
  responses: {
    200: { description: 'Доход, стоимость работы, остаток', content: json(MgmtContractorSummary) },
    ...bad,
    ...denied,
  },
});
export const contractorSummaryHandler =
  (deps: ApiDeps): RouteHandler<typeof contractorSummaryRoute, AppEnv> =>
  async (c) => {
    const query = c.req.valid('query');
    return c.json(
      await inMgmt(deps, c, (tx, v) => firmContractorSummary(tx, { ...v, ...query })),
      200,
    );
  };

export const contractorListRoute = createRoute({
  method: 'get',
  path: '/mgmt/reports/contractors',
  tags,
  summary: '«По контрагентам»: страница списка',
  middleware: [maView] as const,
  request: { query: ListQueryParams.extend(MgmtPeriodQuery.shape) },
  responses: {
    200: { description: 'Страница списка', content: json(MgmtContractorList) },
    ...listQueryResponses,
    ...denied,
  },
});
export const contractorListHandler =
  (deps: ApiDeps): RouteHandler<typeof contractorListRoute, AppEnv> =>
  async (c) => {
    const params = c.req.valid('query');
    const query = listQueryOf(params);
    const { rows, ...page } = await inMgmt(deps, c, (tx, v) =>
      listFirmContractors(tx, { ...v, year: params.year, month: params.month }, query),
    );
    return c.json(
      {
        ...page,
        items: rows.map(({ id, name, responsible, income, work, net, percent, extra }) => ({
          id,
          name,
          responsible,
          income,
          work,
          net,
          percent,
          extra,
        })),
      },
      200,
    );
  };

export const contractorValuesRoute = createRoute({
  method: 'get',
  path: '/mgmt/reports/contractors/values',
  tags,
  summary: '«По контрагентам»: значения столбца для фильтра',
  middleware: [maView] as const,
  request: { query: ListValuesQuery.extend(MgmtPeriodQuery.shape) },
  responses: {
    200: { description: 'Значения столбца', content: json(ListValues) },
    ...listQueryResponses,
    ...denied,
  },
});
export const contractorValuesHandler =
  (deps: ApiDeps): RouteHandler<typeof contractorValuesRoute, AppEnv> =>
  async (c) => {
    const { col, q, year, month } = c.req.valid('query');
    return c.json(
      await inMgmt(deps, c, (tx, v) => firmContractorValues(tx, { ...v, year, month }, col, q)),
      200,
    );
  };

export const contractorExportRoute = createRoute({
  method: 'get',
  path: '/mgmt/reports/contractors/export',
  tags,
  summary: '«По контрагентам» в Excel',
  middleware: [maView, canExport] as const,
  request: { query: ListExportParams.extend(MgmtPeriodQuery.shape) },
  responses: {
    200: { description: 'Файл Excel', content: xlsxContent },
    ...listQueryResponses,
    ...exportRateResponses,
    ...denied,
  },
});
export const contractorExportHandler =
  (deps: ApiDeps): RouteHandler<typeof contractorExportRoute, AppEnv> =>
  async (c) => {
    const params = c.req.valid('query');
    const query = listQueryOf(params);
    const keys = [...new Set(params.cols.split(','))];
    return withExportSlot(deps, c.get('session')!.userId, async () => {
      const out = await inMgmt(
        deps,
        c,
        async (tx, v) => ({
          ...(await exportFirmContractors(
            tx,
            { ...v, year: params.year, month: params.month },
            query,
            keys,
          )),
          t: v.raw,
        }),
        'export',
      );
      return xlsxResponse(c, { ...out, title: out.t('mar.rep.cp'), today: deps.clock.now() });
    });
  };

export const planReportRoute = createRoute({
  method: 'get',
  path: '/mgmt/reports/plan',
  tags,
  summary: '«План расходов» периода',
  middleware: [maView] as const,
  request: { query: MgmtPeriodQuery },
  responses: {
    200: { description: 'План, факт и прогноз денег', content: json(MgmtPlanReport) },
    ...bad,
    ...denied,
  },
});
export const planReportHandler =
  (deps: ApiDeps): RouteHandler<typeof planReportRoute, AppEnv> =>
  async (c) => {
    const query = c.req.valid('query');
    return c.json(await inMgmt(deps, c, (tx, v) => firmPlanReport(tx, { ...v, ...query })), 200);
  };

export const planSaveRoute = createRoute({
  method: 'put',
  path: '/mgmt/reports/plan',
  tags,
  summary: 'Записать план расходов месяца',
  middleware: [requirePermission('maView'), requirePermission('maEdit')] as const,
  request: { body: body(MgmtPlanSave) },
  responses: {
    200: { description: 'План записан', content: json(MgmtPlanReport) },
    ...savedResponses,
  },
});
export const planSaveHandler =
  (deps: ApiDeps): RouteHandler<typeof planSaveRoute, AppEnv> =>
  async (c) => {
    const input = c.req.valid('json');
    const out = await inMgmt(deps, c, async (tx, v) => {
      await saveFirmPlan(tx, input, v);
      const [year, month] = input.month.split('-') as [string, string];
      return firmPlanReport(tx, { ...v, year, month });
    });
    return c.json(out, 200);
  };

/* ───────────── Отчёт таблицей в Excel ───────────── */

interface Table {
  columns: { label: string; type: ListColumnType }[];
  rows: XlsxCell[][];
}
const text = (label: string) => ({ label, type: 'text' as const });
const money = (label: string) => ({ label, type: 'money' as const });
const total = (lines: readonly { values: readonly number[] }[], n: number) =>
  sumOf(lines, (l) => l.values[n] ?? 0);

const CAPITAL_TEXT = {
  cap0: 'mar.bal.c.cap0',
  'own+': 'mar.bal.c.own_in',
  'own-': 'mar.bal.c.own_out',
  was: 'mar.bal.c.was',
  net: 'mar.bal.c.net_each',
  bon: 'mar.bal.c.bon',
} as const satisfies Record<string, UiTextKey>;

/** Таблица отчёта теми же строками, что «По месяцам» на экране. */
async function reportTable(
  tx: Tx,
  v: MgmtView,
  q: z.output<typeof MgmtTableExportQuery>,
): Promise<Table> {
  const { t } = v;
  const byMonth = (months: readonly string[], rows: [string, readonly number[]][]): Table => ({
    columns: [text(t('mar.state.line')), ...months.map((m) => money(monthLabel(m)))],
    rows: rows.map(([name, values]) => [name, ...values]),
  });
  if (q.report === 'profit') {
    const r = await firmProfitReport(tx, { ...v, year: q.year });
    return byMonth(r.months, [
      ...r.income.map((l): [string, number[]] => [l.name, l.values]),
      [t('mar.rep.income'), r.inc],
      ...r.expenses.map((l): [string, number[]] => [l.name, l.values]),
      [t('mar.rep.expenses'), r.exp],
      [t('mar.rep.profit'), r.net],
    ]);
  }
  if (q.report === 'cash') {
    const r = await firmCashReport(tx, { ...v, year: q.year });
    return byMonth(r.months, [
      [t('mar.rep.start'), r.start],
      ...r.income.map((l): [string, number[]] => [l.name, l.values]),
      [t('mar.rep.came'), r.months.map((_, n) => total(r.income, n))],
      ...r.expenses.map((l): [string, number[]] => [l.name, l.values]),
      [t('mar.rep.went'), r.months.map((_, n) => total(r.expenses, n))],
      [t('mar.rep.end'), r.end],
    ]);
  }
  if (q.report === 'cash_days') {
    const r = await firmCashDaysReport(tx, { ...v, month: `${q.year}-${q.month}` });
    const shown = r.days.slice(0, r.end.length);
    const label = (d: (typeof shown)[number]) =>
      [
        `${formatDateRu(d.date)}, ${t(`mar.day.ws.${weekdayMondayFirst(d.date)}` as UiTextKey)}`,
        d.kind === 'off' ? t('mar.day.off_one') : d.kind === 'work_sat' ? t('mar.day.sat') : d.name,
      ]
        .filter(Boolean)
        .join(', ');
    const sums = (name: string, values: readonly number[]): XlsxCell[] => [
      name,
      ...values,
      sumOf(values, (x) => x),
    ];
    const ends = (name: string, values: readonly number[]): XlsxCell[] => [name, ...values, null];
    const came = shown.map((_, n) => total(r.income, n));
    const went = shown.map((_, n) => total(r.expenses, n));
    return {
      columns: [
        text(t('mar.day.item')),
        ...shown.map((d) => money(label(d))),
        money(t('mar.rep.total')),
      ],
      rows: [
        ends(t('mar.rep.start'), r.start),
        ...r.income.map((l) => sums(l.name, l.values)),
        sums(t('mar.rep.came'), came),
        ...r.expenses.map((l) => sums(l.name, l.values)),
        sums(t('mar.rep.went'), went),
        ends(t('mar.rep.end'), r.end),
      ],
    };
  }
  if (q.report === 'balance') {
    const r = await firmBalanceReport(tx, { ...v, year: q.year });
    const line = (x: { key: string; values: number[] }): [string, number[]] => [
      t(`mar.state.${x.key}` as UiTextKey),
      x.values,
    ];
    const seen = (x: { values: number[] }) => x.values.some(Boolean);
    return {
      columns: [text(t('mar.bal.month_end')), ...r.months.map((m) => money(monthLabel(m)))],
      rows: [
        ...r.has.filter(seen).map(line),
        [t('mar.bal.assets'), r.hasTotal] as [string, number[]],
        ...r.owe.filter(seen).map(line),
        [t('mar.bal.liabilities'), r.oweTotal] as [string, number[]],
        ...r.capital
          .filter(seen)
          .map((x): [string, number[]] => [
            t(CAPITAL_TEXT[x.key], { date: formatDateRu(r.since) }),
            x.values,
          ]),
        [t('mar.bal.capital'), r.capitalTotal] as [string, number[]],
      ].map(([name, values]) => [name, ...values]),
    };
  }
  if (q.report === 'state') {
    const r = await firmStateReport(tx, v);
    const has = new Set<string>(STATE_HAS);
    const sum = (name: UiTextKey, value: number): XlsxCell[] => [
      t('mar.state.total'),
      t(name),
      '',
      '',
      null,
      null,
      value,
    ];
    return {
      columns: [
        text(t('mar.state.section')),
        text(t('mar.state.line')),
        text(t('mar.bal.col.sub')),
        text(t('mar.bal.col.record')),
        { label: t('mar.debt.col.due'), type: 'date' },
        { label: t('mar.debt.col.late'), type: 'int' },
        money(t('mar.state.sum')),
      ],
      rows: [
        ...r.records.map((x): XlsxCell[] => [
          t(has.has(x.key) ? 'mar.state.has' : 'mar.state.owe'),
          t(`mar.state.${x.key}` as UiTextKey),
          x.sub,
          [x.title, x.hint].filter(Boolean).join(' · '),
          x.due ? formatDateRu(x.due) : null,
          x.late || null,
          x.sum,
        ]),
        sum('mar.rep.has', r.hasTotal),
        sum('mar.rep.owe', r.oweTotal),
        sum('mar.state.left', r.net),
      ],
    };
  }
  const r = await firmPlanReport(tx, { ...v, year: q.year, month: q.month });
  const rows = r.rows.filter((x) => x.plan || x.fact);
  const plan = sumOf(rows, (x) => x.plan);
  const fact = sumOf(rows, (x) => x.fact);
  return {
    columns: [
      text(t('mar.plan.item')),
      money(t('mar.plan.plan')),
      money(t('mar.plan.fact')),
      money(t('mar.plan.left')),
    ],
    rows: [
      ...rows.map((x) => [x.name, x.plan, x.fact, x.plan - x.fact]),
      [t('mar.plan.all'), plan, fact, plan - fact],
    ],
  };
}

const REPORT_TITLE = {
  profit: 'mar.rep.prof',
  cash: 'mar.rep.cash',
  cash_days: 'mar.rep.cash',
  state: 'mar.rep.state',
  balance: 'mar.rep.bal',
  plan: 'mar.rep.plan',
} as const satisfies Record<string, UiTextKey>;

export const reportExportRoute = createRoute({
  method: 'get',
  path: '/mgmt/reports/export',
  tags,
  summary: 'Отчёт в Excel: прибыль, движение денег, что есть и что должны, баланс, план расходов',
  middleware: [maView, canExport] as const,
  request: { query: MgmtTableExportQuery },
  responses: {
    200: { description: 'Файл Excel', content: xlsxContent },
    ...bad,
    ...exportRateResponses,
    ...denied,
  },
});
export const reportExportHandler =
  (deps: ApiDeps): RouteHandler<typeof reportExportRoute, AppEnv> =>
  async (c) => {
    const query = c.req.valid('query');
    return withExportSlot(deps, c.get('session')!.userId, async () => {
      const out = await inMgmt(
        deps,
        c,
        async (tx, v) => ({ ...(await reportTable(tx, v, query)), t: v.raw }),
        'export',
      );
      return xlsxResponse(c, {
        ...out,
        title: out.t(REPORT_TITLE[query.report]),
        today: deps.clock.now(),
        more: false,
        total: out.rows.length,
      });
    });
  };
