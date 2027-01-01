import {
  payAccounts,
  payGrossNow,
  payHistoryOf,
  payHowOf,
  payListView,
  payOptionsOf,
  payOutView,
  payOverviewOf,
  payPersonReport,
  payPersonView,
  paySheetView,
  paySummaryReport,
  payTaxesView,
  payTimesheetView,
  payWithholdView,
  type PayBook,
} from '@buhuchet/db';
import {
  bishkekDate,
  formatDateRu,
  hasPermission,
  monthClosedText,
  RecordNotFoundError,
  type YearMonth,
} from '@buhuchet/domain';
import {
  PayGross,
  PayHistoryItems,
  PayHistoryParam,
  PayHow,
  PayHowQuery,
  PayListView,
  PayMonthParam,
  PayMonthQuery,
  PayOptions,
  PayOutView,
  PayOverview,
  PayPeriodQuery,
  PayPersonMonthQuery,
  PayPersonPeriodQuery,
  PayPersonQuery,
  PayPersonReport,
  PayPersonView,
  PaySheetView,
  PaySummaryReport,
  PayTaxes,
  PayTimesheetView,
  PayWithholdView,
  Uuid,
} from '@buhuchet/shared';
import { z } from 'zod';
import { payMethod, refusalText, type PayMethod } from './common';

/* Чтение окон и подвкладок «Зарплаты»: всё — с правом «Видеть зарплату всех». */

export const IdParam = z.object({ id: Uuid });

/** Почему документа за месяц быть не может — текстом для «Обзора» (прототип `maSheetWhy`). */
const refusalOf = (code: string | null, month: YearMonth, book: PayBook) =>
  code
    ? {
        code,
        text:
          code === 'mgmt_month_closed'
            ? monthClosedText('pay', month)
            : refusalText(code, { date: formatDateRu(book.start) }),
      }
    : null;

/** Месяц внутри учёта: раньше начала и позже сегодняшнего — крайний. */
const inBook = (book: PayBook, month: YearMonth): YearMonth =>
  book.months.includes(month)
    ? month
    : month > book.months[0]!
      ? book.months[0]!
      : book.months.at(-1)!;

export const readMethods: readonly PayMethod[] = [
  payMethod({
    method: 'get',
    path: '/options',
    summary: 'Общее для экрана «Зарплата»: месяцы, люди, способы оплаты',
    right: 'view',
    out: PayOptions,
    run: async (tx, req) => ({
      ...(await payOptionsOf(tx, await req.book())),
      can: {
        run: hasPermission(req.subject, 'payRun'),
        export: hasPermission(req.subject, 'export'),
        staff: hasPermission(req.subject, 'staff'),
      },
    }),
  }),
  payMethod({
    method: 'get',
    path: '/overview',
    summary: '«Обзор» месяца: кому, за что и сколько, что делать дальше',
    right: 'view',
    query: PayMonthQuery,
    out: PayOverview,
    run: async (tx, req, { query }) => {
      const book = await req.book();
      const o = await payOverviewOf(tx, book, inBook(book, query.month), req.t);
      return { ...o, refusal: refusalOf(o.refusal, o.month, book) };
    },
  }),
  payMethod({
    method: 'get',
    path: '/how',
    summary: '«Как посчитано»: строки начисления, удержания, выплаты, сколько стоит фирме',
    right: 'view',
    query: PayHowQuery,
    out: PayHow,
    run: async (tx, req, { query }) => {
      const book = await req.book();
      const how = await payHowOf(tx, book, query.personId, query.month, req.t, {
        fix: query.fix === '1',
      });
      if (!how) throw new RecordNotFoundError('pay_sheet', query.personId);
      return how;
    },
  }),
  payMethod({
    method: 'get',
    path: '/gross',
    summary: 'Начислено человеку за месяц сейчас — для «Корректировки»',
    right: 'view',
    query: PayPersonMonthQuery,
    out: PayGross,
    run: async (tx, req, { query }) => ({
      gross: await payGrossNow(tx, await req.book(), query.personId, query.month),
    }),
  }),
  payMethod({
    method: 'get',
    path: '/sheets/{id}',
    summary: 'Документ начисления',
    right: 'view',
    params: IdParam,
    out: PaySheetView,
    run: async (tx, req, { params }) => {
      const s = await paySheetView(tx, await req.book(), params.id, req.t);
      return { ...s, approvedOn: s.approvedOn && bishkekDate(s.approvedOn) };
    },
  }),
  payMethod({
    method: 'get',
    path: '/lists/{id}',
    summary: 'Ведомость на выплату',
    right: 'view',
    params: IdParam,
    out: PayListView,
    run: async (tx, req, { params }) => payListView(tx, await req.book(), params.id, req.t),
  }),
  payMethod({
    method: 'get',
    path: '/outs/{id}',
    summary: 'Карточка одной выплаты',
    right: 'view',
    params: IdParam,
    out: PayOutView,
    run: async (tx, req, { params }) => payOutView(tx, await req.book(), params.id),
  }),
  payMethod({
    method: 'get',
    path: '/taxes',
    summary: 'Налог и взносы с зарплаты к уплате',
    right: 'view',
    out: PayTaxes,
    run: async (tx, req) => ({
      items: payTaxesView(await req.book()),
      accounts: (await payAccounts(tx, req.t)).map((a) => ({ key: a.key, label: a.label })),
    }),
  }),
  payMethod({
    method: 'get',
    path: '/people/{id}',
    summary: '«Оплата труда» сотрудника',
    right: 'view',
    params: IdParam,
    query: PayPersonQuery,
    out: PayPersonView,
    run: async (tx, req, { params, query }) =>
      payPersonView(tx, await req.book(), params.id, query.on ?? req.today, req.t),
  }),
  payMethod({
    method: 'get',
    path: '/timesheets/{month}',
    summary: 'Табель месяца',
    right: 'view',
    params: PayMonthParam,
    out: PayTimesheetView,
    run: async (tx, req, { params }) => {
      const book = await req.book();
      return payTimesheetView(tx, book, inBook(book, params.month));
    },
  }),
  payMethod({
    method: 'get',
    path: '/withholdings',
    summary: '«Удержать лишнее»: сколько выдано лишнего и из каких месяцев можно удержать',
    right: 'view',
    query: PayPersonMonthQuery,
    out: PayWithholdView,
    run: async (tx, req, { query }) =>
      payWithholdView(tx, await req.book(), query.personId, query.month),
  }),
  payMethod({
    method: 'get',
    path: '/reports/summary',
    summary: 'Отчёт «Свод»: остаток, начислено, удержано, выплачено',
    right: 'view',
    query: PayPeriodQuery,
    out: PaySummaryReport,
    run: async (_tx, req, { query }) => {
      const book = await req.book();
      return paySummaryReport(book, inBook(book, query.from), inBook(book, query.to));
    },
  }),
  payMethod({
    method: 'get',
    path: '/reports/person',
    summary: 'Отчёт «По сотруднику» по месяцам',
    right: 'view',
    query: PayPersonPeriodQuery,
    out: PayPersonReport,
    run: async (_tx, req, { query }) => {
      const book = await req.book();
      return payPersonReport(
        book,
        query.personId,
        inBook(book, query.from),
        inBook(book, query.to),
        req.t,
      );
    },
  }),
  payMethod({
    method: 'get',
    path: '/history/{entity}/{id}',
    summary: 'История документа, ведомости или сотрудника — словами',
    right: 'view',
    params: PayHistoryParam,
    out: PayHistoryItems,
    run: async (tx, req, { params }) => ({
      items: (await payHistoryOf(tx, params.entity, params.id, req.t)).map((x) => ({
        ...x,
        at: x.at.toISOString(),
      })),
    }),
  }),
];
