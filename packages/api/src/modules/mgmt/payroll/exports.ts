import {
  payHowOf,
  payListView,
  payMonthText,
  payPersonReport,
  paySheetView,
  paySummaryReport,
  payTimesheetView,
  type Tx,
} from '@buhuchet/db';
import { formatDateRu, payNumber, type ListColumnType } from '@buhuchet/domain';
import { PayMonthParam, PayPeriodQuery, PayPersonPeriodQuery } from '@buhuchet/shared';
import type { Context } from 'hono';
import type { ApiDeps } from '../../../deps';
import type { AppEnv } from '../../../env';
import { withExportSlot, xlsxResponse } from '../../../lists/export';
import { inPayroll, payExport, type PayMethod, type PayReq } from './common';
import { IdParam } from './read';

/* Excel вкладки «Зарплата»: документ, «Excel для банка», табель, отчёты (прототип `maSheetXls`, `maPlXls`,
   `maTabXls`, `maPayReps`). Листы — готовые: заголовки уже из словаря. */

interface Sheet {
  title: string;
  columns: { label: string; type: ListColumnType }[];
  rows: (string | number | null)[][];
}
type Kind = 'text' | 'money' | 'int';
const cols = (...list: [string, Kind][]): Sheet['columns'] =>
  list.map(([label, type]) => ({ label, type }));

function file(
  deps: ApiDeps,
  c: Context<AppEnv>,
  make: (tx: Tx, req: PayReq) => Promise<Sheet>,
): Promise<Response> {
  return withExportSlot(deps, c.get('session')!.userId, async () => {
    const sheet = await inPayroll(deps, c, make, 'export');
    return xlsxResponse(c, {
      ...sheet,
      today: deps.clock.now(),
      more: false,
      total: sheet.rows.length,
      t: (label) => label,
    });
  });
}

const monthName = (m: string) => payMonthText(m).toLowerCase();

export const exportMethods: readonly PayMethod[] = [
  payExport({
    path: '/sheets/{id}/export',
    summary: 'Документ начисления в Excel',
    params: IdParam,
    run: (deps, c, { params }) =>
      file(deps, c, async (tx, req) => {
        const book = await req.book();
        const s = await paySheetView(tx, book, params.id, req.t);
        const info = book.sheets.find((x) => x.id === params.id)!;
        const raw = new Map((info.fix ? info.fixRows : info.rows).map((r) => [r.personId, r]));
        const { t } = req;
        return {
          title: t('pay.xls.sheet', { month: monthName(s.month) }),
          columns: cols(
            [t('pay.c.name'), 'text'],
            [t('mac.e_kind'), 'text'],
            [t('pay.c.gross'), 'money'],
            [t('pay.how.soc_short'), 'money'],
            [t('pay.how.tax_short'), 'money'],
            [t('pay.c.net'), 'money'],
            [t('pay.out.adv'), 'money'],
            [t('pay.doc.due'), 'money'],
            [t('pay.c.given'), 'money'],
            [t('pay.c.left'), 'money'],
            [t('pay.c.firm'), 'money'],
            [t('pay.c.top'), 'money'],
            [t('pay.c.cost'), 'money'],
          ),
          rows: s.rows.map((r) => [
            r.name,
            t(`mac.kind.${r.kind}`),
            r.gross,
            r.soc,
            r.tax,
            r.net,
            r.advance,
            r.due,
            // «Аванс» включает удержанное, поэтому выплаченное — отдельно (прототип `maGot(…, 'pay')`).
            book.balances.paid(r.personId, s.month, 'pay'),
            r.left,
            raw.get(r.personId)?.firm ?? 0,
            raw.get(r.personId)?.top ?? 0,
            r.cost,
          ]),
        };
      }),
  }),
  payExport({
    path: '/lists/{id}/export',
    summary: '«Excel для банка»: получатель, реквизиты, сумма, назначение',
    params: IdParam,
    run: (deps, c, { params }) =>
      file(deps, c, async (tx, req) => {
        const l = await payListView(tx, await req.book(), params.id, req.t);
        const { t } = req;
        const purpose = t(l.kind === 'adv' ? 'pay.xls.purpose_adv' : 'pay.xls.purpose_pay', {
          month: monthName(l.month),
        });
        return {
          title: t('pay.xls.list', { n: l.no, month: monthName(l.month) }),
          columns: cols(
            [t('pay.xls.payee'), 'text'],
            [t('pay.xls.requisites'), 'text'],
            [t('pay.c.sum'), 'money'],
            [t('pay.xls.purpose'), 'text'],
          ),
          rows: l.rows
            .filter((r) => !r.off || r.out)
            .map((r) => [r.name, r.requisites, r.out?.sum ?? r.amount, purpose]),
        };
      }),
  }),
  payExport({
    path: '/timesheets/{month}/export',
    summary: 'Табель в Excel',
    params: PayMonthParam,
    run: (deps, c, { params }) =>
      file(deps, c, async (tx, req) => {
        const s = await payTimesheetView(tx, await req.book(), params.month);
        const { t } = req;
        return {
          title: t('pay.time.no', { month: monthName(s.month) }),
          columns: cols(
            [t('pay.c.name'), 'text'],
            ...s.days.map((d): [string, Kind] => [String(Number(d.date.slice(8))), 'text']),
            [t('pay.time.days'), 'int'],
            [t('pay.c.hours'), 'text'],
          ),
          rows: s.rows.map((r) => [
            r.name,
            ...r.cells.map((x) =>
              x.kind === 'none'
                ? ''
                : x.kind === 'off'
                  ? t('pay.time.mark.off')
                  : x.kind === 'absence'
                    ? t(`pay.time.mark.${x.absence}`)
                    : payNumber(x.hours),
            ),
            r.days,
            payNumber(r.hours),
          ]),
        };
      }),
  }),
  payExport({
    path: '/reports/summary/export',
    summary: 'Отчёт «Свод» в Excel',
    query: PayPeriodQuery,
    run: (deps, c, { query }) =>
      file(deps, c, async (_tx, req) => {
        const r = paySummaryReport(await req.book(), query.from, query.to);
        const { t } = req;
        return {
          title: t('pay.xls.summary', { from: monthName(query.from), to: monthName(query.to) }),
          columns: cols(
            [t('pay.c.name'), 'text'],
            [t('pay.rep.before'), 'money'],
            [t('pay.c.gross'), 'money'],
            [t('pay.c.held'), 'money'],
            [t('pay.c.given'), 'money'],
            [t('pay.rep.after'), 'money'],
          ),
          rows: r.rows.map((x) => [x.name, x.before, x.gross, x.held, x.paid, x.after]),
        };
      }),
  }),
  payExport({
    path: '/reports/person/export',
    summary: 'Отчёт «По сотруднику» в Excel',
    query: PayPersonPeriodQuery,
    run: (deps, c, { query }) =>
      file(deps, c, async (_tx, req) => {
        const { t } = req;
        const r = payPersonReport(await req.book(), query.personId, query.from, query.to, t);
        const titles = [...new Set(r.months.flatMap((m) => m.lines.map((l) => l.title)))];
        const line = (name: string, value: (m: (typeof r.months)[number]) => number) => [
          name,
          ...r.months.map(value),
        ];
        return {
          title: t('pay.xls.person', { name: r.name }),
          columns: cols(
            [t('pay.xls.row'), 'text'],
            ...r.months.map((m): [string, Kind] => [payMonthText(m.month), 'money']),
          ),
          rows: [
            line(t('pay.rep.before'), (m) => m.before),
            ...titles.map((x) =>
              line(x, (m) => m.lines.filter((l) => l.title === x).reduce((a, l) => a + l.sum, 0)),
            ),
            line(t('pay.c.gross'), (m) => m.gross),
            line(t('pay.rep.held'), (m) => m.held),
            line(t('pay.c.given'), (m) => m.paid),
            line(t('pay.rep.after'), (m) => m.after),
            line(t('pay.c.cost'), (m) => m.cost),
          ],
        };
      }),
  }),
  payExport({
    path: '/reports/slip/export',
    summary: 'Расчётный листок в Excel',
    query: PayPersonPeriodQuery,
    run: (deps, c, { query }) =>
      file(deps, c, async (tx, req) => {
        const { t } = req;
        const h = await payHowOf(tx, await req.book(), query.personId, query.to, t);
        const rows: Sheet['rows'] = h
          ? [
              ...h.lines.map((l) => [l.title, l.sum]),
              [t('pay.how.all'), h.gross],
              [t('pay.how.soc'), -h.soc],
              [t('pay.how.tax'), -h.tax],
              [t('pay.c.net'), h.net],
              ...h.payouts.map((p) => [
                `${t(`pay.out.${p.kind}`)} · ${formatDateRu(p.date)}`,
                p.sum,
              ]),
              [t('pay.how.left'), h.left],
            ]
          : [];
        return {
          title: t('pay.xls.slip', { name: h?.name ?? '', month: monthName(query.to) }),
          columns: cols([t('pay.xls.row'), 'text'], [t('pay.c.sum'), 'money']),
          rows,
        };
      }),
  }),
];
