import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  calendarContractors,
  calendarEmployees,
  calendarForecast,
  calendarReportRows,
  calendarSeriesRows,
  calendarTaskRows,
  contractorScope,
  homeWaitingReports,
  homeWaitingTasks,
  orgMenuSettings,
  waitingAiProposals,
  withOrgContext,
  type Tx,
} from '@buhuchet/db';
import {
  bishkekDate,
  calStatStatus,
  formatText,
  hasPermission,
  periodLabel,
  reportMarkOf,
  scopeOf,
  seriesStopText,
  type AccessSubject,
  type IsoDate,
  type Translate,
} from '@buhuchet/domain';
import {
  CalendarData,
  CalendarEventsQuery,
  HomeWaiting,
  type CalendarPlace,
  type HomeWaitingItem,
} from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { orgContextOf, requireEmployee } from '../../middleware/access';
import { subjectOf, todayOf } from '../contractors/common';
import { serverTexts } from '../l10n/texts';
import { error, ownReportsEmployeeOf, reportScopeOf } from '../reports/common';
import { ruleBody, seriesSeeAll } from '../tasks/series';
import { cpScopeOf, taskAccessOf, viewerOf } from '../tasks/common';

/*
 * Календарь событий (доработки 29.11.2026: «Главная», «Отчеты для сдачи» → «Календарь», «Задачи» →
 * «Календарь»; ТЗ «Доработки 29.11.2026: календарь», блок 8 «Права»; прототип v172–v175
 * modules/calendar.js) и «Ждут моих действий» «Главной» (прототип modules/home.js `homeActList`).
 * Своего права нет: отчёты и оплаты — с «Просматривать отчёты» и её областью (оплаты — при «Учёте
 * оплаты налогов»), прогноз — по назначениям контрагентов той же области, задачи — как в списке задач
 * (`taskAccessOf`), повторы — свои (постановщик или исполнитель) или все с «Видеть задачи всех».
 * Организация — из сеанса (`withOrgContext`, RLS). Какое событие в каком дне, фильтры и числа —
 * правила домена у интерфейса.
 */

async function translator(deps: ApiDeps): Promise<Translate> {
  const texts = await serverTexts(deps);
  return (key, params) => formatText(texts(key), params);
}

export const calendarRoute = createRoute({
  method: 'get',
  path: '/calendar',
  tags: ['home'],
  summary: 'Календарь событий: отчёты, прогноз, оплаты, задачи и повторы за период',
  middleware: [requireEmployee] as const,
  request: { query: CalendarEventsQuery },
  responses: {
    200: {
      description:
        'То, что сотрудник видит в списках, за период (и просроченное); часть без права или функции — пустая',
      content: { 'application/json': { schema: CalendarData } },
    },
    400: { description: 'Неверный период: «по» раньше «с» или дольше 42 дней', content: error },
    401: { description: 'Нет входа', content: error },
    403: {
      description:
        'Не сотрудник; в «Отчетах» — нет «Просматривать отчёты» или выключен «Календарь отчётов»; в «Задачах» — выключены «Задачи»',
      content: error,
    },
  },
});

/** Что видно в месте: отчёты — с «Просматривать отчёты», задачи — при включённых «Задачах». */
function partsOf(
  place: CalendarPlace,
  subject: AccessSubject,
  features: { tasks: boolean; calendar: boolean },
) {
  const repView = hasPermission(subject, 'repView');
  if (place === 'rep') {
    if (!repView) apiFail(403, 'forbidden', 'Нет права «Просматривать отчёты»');
    if (!features.calendar)
      apiFail(403, 'calendar_off', 'Календарь отчётов выключен в учётной политике');
  }
  if (place === 'task' && !features.tasks)
    apiFail(403, 'tasks_off', 'Задачи выключены в учётной политике');
  return {
    reports: place !== 'task' && repView,
    tasks: place !== 'rep' && features.tasks,
  };
}

async function reportPart(
  tx: Tx,
  t: Translate,
  o: {
    subject: AccessSubject;
    today: IsoDate;
    from: IsoDate;
    to: IsoDate;
    taxpay: boolean;
    confirmOn: boolean;
  },
) {
  const { subject } = o;
  const own = ownReportsEmployeeOf(subject);
  const [rows, forecast] = await Promise.all([
    calendarReportRows(tx, {
      scope: reportScopeOf(subject),
      today: o.today,
      taxpay: o.taxpay,
      from: o.from,
      to: o.to,
    }),
    calendarForecast(tx, { from: o.from, to: o.to, today: o.today, ownEmployeeId: own }),
  ]);
  return {
    reports: rows.map((r) => ({
      id: r.id,
      contractorId: r.contractorId,
      contractorName: r.contractorName,
      typeCode: r.typeCode,
      typeShort: r.typeShort,
      place: r.place,
      act: r.act,
      status: r.status,
      stat: calStatStatus(r.status, reportMarkOf(r, o.confirmOn)),
      periodLabel: periodLabel(
        { period: r.period, start: r.periodStart, event: r.eventDate, days: r.termDays },
        t,
      ),
      due: r.due,
      payDue: r.payDue,
      amount: r.amount,
      paid: r.paid,
      overdue: r.overdue,
      payOverdue: r.payOverdue,
      dueMoved: r.dueMoved,
      responsibleId: r.responsibleId,
      responsibleName: r.responsibleName,
    })),
    forecast,
  };
}

export function calendarHandler(deps: ApiDeps): RouteHandler<typeof calendarRoute, AppEnv> {
  return async (c) => {
    const { place, from, to } = c.req.valid('query');
    const subject = subjectOf(c);
    const today = todayOf(deps);
    const ctx = orgContextOf(c);
    const t = await translator(deps);
    const body = await withOrgContext(deps.db, ctx, async (tx) => {
      const settings = await orgMenuSettings(tx, ctx.orgId);
      const f = settings.features;
      const parts = partsOf(place, subject, f);
      const own = ownReportsEmployeeOf(subject);
      const seeSeries = seriesSeeAll(subject);
      const [rep, tasks, series, employees, contractors] = await Promise.all([
        parts.reports
          ? reportPart(tx, t, {
              subject,
              today,
              from,
              to,
              taxpay: f.taxpay,
              confirmOn: settings.reportConfirm,
            })
          : null,
        parts.tasks ? calendarTaskRows(tx, { where: taskAccessOf(subject), today, from, to }) : [],
        parts.tasks
          ? calendarSeriesRows(tx, {
              employeeId: seeSeries ? null : subject.employeeId,
              state: 'active',
            })
          : [],
        calendarEmployees(tx),
        // Контрагенты «Фильтров» (прототип `visCps`) — только кому их можно видеть: где есть отчёты —
        // в области отчётов, иначе (задачи) — с «Просматривать контрагентов» в её области.
        parts.reports && place !== 'task'
          ? calendarContractors(tx, contractorScope(own))
          : parts.tasks && hasPermission(subject, 'cpView')
            ? calendarContractors(tx, cpScopeOf(subject))
            : [],
      ]);
      const names = new Map(employees.map((e) => [e.id, e.shortName]));
      const types = new Map<string, string>();
      for (const r of rep?.reports ?? []) types.set(r.typeCode, r.typeShort);
      const categories = new Map<string, string>();
      for (const x of [...tasks, ...series]) categories.set(x.category, x.categoryName);
      const sorted = (m: Map<string, string>) =>
        [...m]
          .map(([id, name]) => ({ id, name }))
          .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
      const seeReportsAll = parts.reports && scopeOf(subject, 'reports') === 'all';
      const seeTasksAll = parts.tasks && hasPermission(subject, 'tasksAll');
      const seeOthers =
        place === 'task'
          ? seeTasksAll
          : place === 'rep'
            ? seeReportsAll
            : seeReportsAll || seeTasksAll;
      return {
        place,
        from,
        to,
        today,
        taxpay: f.taxpay,
        tasksOn: f.tasks,
        seeOthers,
        seeReportsAll,
        seeTasksAll,
        taskCreate: f.tasks && hasPermission(subject, 'tasksCreate'),
        reports: rep?.reports ?? [],
        forecast: (rep?.forecast ?? []).map((x) => ({
          contractorId: x.contractorId,
          contractorName: x.contractorName,
          typeCode: x.typeCode,
          typeShort: x.typeShort,
          periodStart: x.periodStart,
          periodLabel: periodLabel({ period: x.period, start: x.periodStart }, t),
          due: x.due,
          responsibleId: x.responsibleId,
          responsibleName: x.responsibleId ? (names.get(x.responsibleId) ?? null) : null,
        })),
        tasks: tasks.map(({ seriesId, ...x }) => ({ ...x, series: seriesId !== null })),
        series: series.map((s) => ({
          id: s.id,
          title: s.title,
          rule: ruleBody(s.rule),
          start: s.start,
          term: s.term,
          state: s.state,
          lastDate: s.lastDate,
          made: s.made,
          executorId: s.executorId,
          executorName: s.executorName,
          authorId: s.authorId,
          contractorId: s.contractorId,
          contractorName: s.contractorName,
          category: s.category,
          categoryName: s.categoryName,
        })),
        options: {
          // Прототип `calFilterPop`: действующие сотрудники без владельца, сам — всегда; кто не видит
          // чужого, получает только себя (поля «Сотрудник» у него нет).
          employees: employees
            .filter((e) =>
              seeOthers
                ? (e.active && !e.owner) || e.id === subject.employeeId
                : e.id === subject.employeeId,
            )
            .map((e) => ({ id: e.id, name: e.shortName })),
          contractors,
          reportTypes: sorted(types),
          categories: sorted(categories),
        },
      };
    });
    return c.json(body, 200);
  };
}

export const homeWaitingRoute = createRoute({
  method: 'get',
  path: '/home/waiting',
  tags: ['home'],
  summary: '«Ждут моих действий» на «Главной»',
  middleware: [requireEmployee] as const,
  responses: {
    200: {
      description:
        'Возвращённое мне на исправление и доработку, ждущее моего подтверждения, остановленные повторы моих задач',
      content: { 'application/json': { schema: HomeWaiting } },
    },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Не сотрудник организации', content: error },
  },
});

/**
 * Порядок — как в прототипе `homeActList`: отчёты на исправление, задачи на доработке, задачи на
 * подтверждение, остановленные повторы, сдачи на подтверждение. Отчёты — с «Просматривать отчёты» в её
 * области, сдачи — ещё при включённом подтверждении и с «Подтверждать сдачу отчётов»; задачи и повторы
 * — при включённых «Задачах», в области списка задач.
 */
export function homeWaitingHandler(deps: ApiDeps): RouteHandler<typeof homeWaitingRoute, AppEnv> {
  return async (c) => {
    const subject = subjectOf(c);
    const ctx = orgContextOf(c);
    const items = await withOrgContext(deps.db, ctx, async (tx) => {
      const settings = await orgMenuSettings(tx, ctx.orgId);
      const f = settings.features;
      const repView = hasPermission(subject, 'repView');
      const confirm =
        settings.reportConfirm && hasPermission(subject, 'repConfirm') && ctx.userId
          ? { userId: ctx.userId, owner: subject.isOwner }
          : null;
      const [reports, tasks, stopped] = await Promise.all([
        repView
          ? homeWaitingReports(tx, {
              scope: reportScopeOf(subject),
              employeeId: subject.employeeId,
              confirm,
            })
          : [],
        f.tasks
          ? homeWaitingTasks(tx, {
              where: taskAccessOf(subject),
              employeeId: subject.employeeId,
              canConfirm: viewerOf(subject).canConfirm,
            })
          : { rework: [], confirm: [] },
        f.tasks ? calendarSeriesRows(tx, { employeeId: subject.employeeId, state: 'stopped' }) : [],
      ]);
      // Предложения от ИИ — первыми (прототип `aiWaitList`): видит только тот, чей ИИ их прислал.
      const out: HomeWaitingItem[] = (await waitingAiProposals(tx, deps.clock.now())).map((p) => ({
        kind: p.state === 'text' ? 'ai_send' : 'ai_prop',
        id: p.id,
        title: p.title,
        reason: '',
        who: null,
        ai: { kind: p.kind, till: bishkekDate(p.expiresAt) },
      }));
      const rep = (kind: 'report_fix' | 'report_confirm') => {
        for (const r of reports)
          if (r.kind === kind)
            out.push({
              kind,
              id: r.id,
              title: `${r.typeShort} · ${r.contractorName}`,
              reason: '',
              who: r.responsibleName,
            });
      };
      rep('report_fix');
      for (const x of [...tasks.rework, ...tasks.confirm])
        if (x.kind === 'task_rework' || x.kind === 'task_confirm')
          out.push({
            kind: x.kind,
            id: x.id,
            title: x.title,
            reason: x.reason,
            who: x.executorName,
          });
      for (const s of stopped)
        out.push({
          kind: 'series_stopped',
          id: s.id,
          title: s.title,
          reason: s.stopReason === 'manual' ? '' : seriesStopText(s.stopReason),
          who: s.executorName,
          contractorName: s.contractorName,
        });
      rep('report_confirm');
      return out;
    });
    return c.json({ items }, 200);
  };
}
