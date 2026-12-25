import { createRoute, type RouteHandler, type z } from '@hono/zod-openapi';
import {
  changeReportsResponsible,
  confirmReport,
  confirmReports,
  employeeShortName,
  lockReport,
  markReportsNotRequired,
  orgMenuSettings,
  reportMessageFacts,
  reportStatusValues,
  returnReportForFix,
  rollbackReport,
  setReportAmount,
  setReportStep,
  submitReport,
  submitReports,
  withOrgContext,
  type OrgContext,
  type ReportConfirmContext,
  type ReportStep,
  type Tx,
} from '@buhuchet/db';
import {
  formatText,
  hasPermission,
  periodFull,
  type AccessSubject,
  type PermissionId,
  type Translate,
} from '@buhuchet/domain';
import {
  ReportAmountRequest,
  ReportBatchConfirmRequest,
  ReportBatchResult,
  ReportBatchSubmitRequest,
  ReportBatchSubmitResult,
  ReportBulkNotRequiredRequest,
  ReportBulkResponsibleRequest,
  ReportBulkResult,
  ReportConfirmRequest,
  ReportFixRequest,
  ReportIdParam,
  ReportRollbackRequest,
  ReportSaved,
  ReportStepRequest,
  ReportSubmitRequest,
  ReportSubmitted,
} from '@buhuchet/shared';
import type { Context } from 'hono';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { orgContextOf, requirePermission } from '../../middleware/access';
import { apiFail } from '../../errors';
import { sessionCaller, takeLineByForm, type AiProposalKind } from '../ai/proposals';
import { serverTexts } from '../l10n/texts';
import { queueTelegramEvents, reportBell, type TelegramEvent } from '../telegram/events';
import { flushEvents } from '../telegram/outbox';
import { fixView } from '../telegram/staff-view';
import { checkResponsible, subjectOf, todayOf } from '../contractors/common';
import { assigneeScopeOf, error, reportScopeOf, withReportErrors } from './common';

/*
 * Сдача и подтверждение отчёта (задача 2.14; ТЗ «Отчеты для сдачи» → «Сдача отчёта», «Подтверждение
 * сдачи», «Откат статуса», «Сумма к уплате»; прототип modules/reports.js reportActions, ui/status-scale.js
 * submitDlg, repConfDlg, repFixDlg, sumDlg, rollbackDlg, setStatus). Что можно — правила @buhuchet/domain
 * в слое данных; здесь — права, учётная политика (подтверждение сдачи, «Файлы в карточках») и ответ.
 * Отчёт блокируется до конца транзакции; версия в теле — «запись изменена другим пользователем».
 */

/** Учётная политика, область «Свои», кто подтверждает и тексты словаря. */
export async function reportActionContext(
  deps: ApiDeps,
  tx: Tx,
  { org, subject, t }: { org: OrgContext; subject: AccessSubject; t: Translate },
): Promise<ReportConfirmContext> {
  // Под блокировкой строки политики (FOR KEY SHARE, до блокировки отчёта): выключение «Статуса «В
  // работе»» не разойдётся с «Взять в работу», идущим в тот же момент (docs/deviations.md п. О-148).
  const { features, reportConfirm, payFirst, inWork } = await orgMenuSettings(tx, org.orgId, {
    lock: true,
  });
  return {
    today: todayOf(deps),
    scope: reportScopeOf(subject),
    contractorScope: assigneeScopeOf(subject),
    confirmOn: reportConfirm,
    filesOn: features.files,
    payFirst,
    inWork,
    t,
    confirmer: {
      canConfirm: hasPermission(subject, 'repConfirm'),
      userId: org.userId ?? null,
      isOwner: subject.isOwner,
    },
  };
}

/** Действие в транзакции организации с отказами модуля ответом API. */
async function run<T>(
  deps: ApiDeps,
  c: Context<AppEnv>,
  act: (tx: Tx, ctx: ReportConfirmContext) => Promise<T>,
): Promise<T> {
  const texts = await serverTexts(deps);
  const t: Translate = (key, params) => formatText(texts(key), params);
  return withOrgContext(deps.db, orgContextOf(c), async (tx) =>
    withReportErrors(async () =>
      act(
        tx,
        await reportActionContext(deps, tx, { org: orgContextOf(c), subject: subjectOf(c), t }),
      ),
    ),
  );
}

export const repeatTexts = (ctx: ReportConfirmContext) => ({
  repeat: ctx.t('report.amount.repeat'),
  afterPayment: ctx.t('report.reason.after_payment'),
});

const saved = { 'application/json': { schema: ReportSaved } };
const batch = { 'application/json': { schema: ReportBatchResult } };
const body = <S extends z.ZodType>(schema: S) => ({
  required: true,
  content: { 'application/json': { schema } },
});

/** Ответы действия с одним отчётом. */
function oneResponses(right: string, refused: string) {
  return {
    200: { description: 'Сделано: новая версия отчёта', content: saved },
    400: { description: 'Неверные данные', content: error },
    401: { description: 'Нет входа', content: error },
    403: { description: right, content: error },
    404: { description: 'Нет такого отчёта или он вне области сотрудника', content: error },
    409: {
      description: `Отчёт изменён другим пользователем; ${refused}`,
      content: error,
    },
  } as const;
}

const batchResponses = (right: string) =>
  ({
    200: { description: 'Сколько сделано и сколько пропущено', content: batch },
    400: { description: 'Неверные данные', content: error },
    401: { description: 'Нет входа', content: error },
    403: { description: right, content: error },
    404: { description: 'Нет такого отчёта или он вне области сотрудника', content: error },
    409: { description: 'Отчёт изменён другим пользователем', content: error },
  }) as const;

const STATUS_RIGHT = 'Нет права «Менять статус сдачи»';
const CONFIRM_RIGHT = 'Нет права «Подтверждать сдачу отчётов» или это свой сданный отчёт';

// Путь — литералом: по нему клиент API (`hc`) строит методы, `string` ломает типы всего клиента.
// Права — все нужные: право группы «Отчёты» уже требует «Просматривать отчёты», право из «Общих» — нет.
const route = <P extends string, B extends z.ZodType>(
  path: P,
  summary: string,
  permissions: readonly PermissionId[],
  schema: B,
  responses: ReturnType<typeof oneResponses>,
) =>
  createRoute({
    method: 'post',
    path,
    tags: ['reports'],
    summary,
    middleware: permissions.map((p) => requirePermission(p)),
    request: { params: ReportIdParam, body: body(schema) },
    responses,
  });

export const submitReportRoute = createRoute({
  method: 'post',
  path: '/reports/{id}/submit',
  tags: ['reports'],
  summary: '«Отметить сданным»',
  middleware: [requirePermission('changeStatus')] as const,
  request: { params: ReportIdParam, body: body(ReportSubmitRequest) },
  responses: {
    ...oneResponses(
      STATUS_RIGHT,
      'отчёт уже сдан, это прежняя версия или вид «Уплата»; строка предложения ИИ уже закрыта',
    ),
    200: {
      description:
        'Сделано: новая версия отчёта; `waitsPayment` — «Сдан» ждёт оплаты, сумма и файлы сохранены',
      content: { 'application/json': { schema: ReportSubmitted } },
    },
  },
});

/**
 * «Отметить сданным» (ТЗ «При отметке «Сдан» указывается дата сдачи, сумма к уплате и можно
 * прикрепить файлы»): сумма и строки вводятся в том же окне, как в прототипе, по праву «Менять статус
 * сдачи»; файлы загружены в окне заранее (блок «Файлы» отчёта).
 */
export function submitReportHandler(
  deps: ApiDeps,
  kindOf: (code: string) => AiProposalKind | undefined,
): RouteHandler<typeof submitReportRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version, aiLine, ...input } = c.req.valid('json');
    // Строка предложения ИИ сохраняется окном сдачи (П15): решает человек с экрана, а не сам ИИ.
    const session = c.get('session');
    if (aiLine && (!session || session.via)) {
      apiFail(403, 'forbidden', 'Нет права на это действие');
    }
    const caller = aiLine ? await sessionCaller(deps, session!, c.get('access')) : null;
    const { report: r, waitsPayment } = await run(deps, c, async (tx, ctx) => {
      const save = () => submitReport(tx, id, input, { ...ctx, version, texts: repeatTexts(ctx) });
      if (!aiLine || !caller) return save();
      const taken = await takeLineByForm(deps, tx, caller, kindOf, { ...aiLine, act: 'rep_done' });
      if (taken.line.entityId !== id) {
        apiFail(409, 'ai_line_report', 'Это предложение про другой отчёт');
      }
      const was = await lockReport(tx, id, ctx.scope);
      const saved = await save();
      // «Сдан» ждёт оплаты: отметки ещё нет, и строка предложения ждёт вместе с отчётом.
      if (!saved.waitsPayment) {
        // Уточнённый вернул переплату: деньги отмена не вернёт, такую сдачу откатывают на экране.
        const refunded = was.paid !== saved.report.paid;
        await taken.done({
          resultId: id,
          ...(!refunded && {
            undo: { from: reportStatusValues(was), to: reportStatusValues(saved.report) },
          }),
        });
      }
      return saved;
    });
    return c.json({ id: r.id, version: r.version, waitsPayment }, 200);
  };
}

export const submitReportsRoute = createRoute({
  method: 'post',
  path: '/reports/submit',
  tags: ['reports'],
  summary: 'Массово «Отметить сданными»',
  middleware: [requirePermission('changeStatus')] as const,
  request: { body: body(ReportBatchSubmitRequest) },
  responses: {
    ...batchResponses(STATUS_RIGHT),
    200: {
      description:
        'Сколько сделано и сколько пропущено (без файла, без суммы, без оплаты, по статусу)',
      content: { 'application/json': { schema: ReportBatchSubmitResult } },
    },
  },
});

/**
 * Массово «Отметить сданными» (ТЗ «Массово: выбрать несколько отчётов и отметить сданными одной датой,
 * суммы вписать в том же окне»): отчёты, которым нужен файл, и уже сданные пропускаются.
 */
export function submitReportsHandler(
  deps: ApiDeps,
): RouteHandler<typeof submitReportsRoute, AppEnv> {
  return async (c) => {
    const { date, items } = c.req.valid('json');
    const result = await run(deps, c, (tx, ctx) =>
      submitReports(tx, items, date, { ...ctx, texts: repeatTexts(ctx) }),
    );
    return c.json(result, 200);
  };
}

export const confirmReportRoute = route(
  '/reports/{id}/confirm',
  '«Подтвердить» сдачу отчёта',
  ['repConfirm'],
  ReportConfirmRequest,
  oneResponses(CONFIRM_RIGHT, 'отчёт не ждёт подтверждения'),
);

/** «Подтвердить» (ТЗ «Подтверждение сдачи»): отметка «Подтверждено», кто и когда. */
export function confirmReportHandler(
  deps: ApiDeps,
): RouteHandler<typeof confirmReportRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version, ...input } = c.req.valid('json');
    const r = await run(deps, c, (tx, ctx) => confirmReport(tx, id, input, { ...ctx, version }));
    return c.json({ id: r.id, version: r.version }, 200);
  };
}

export const confirmReportsRoute = createRoute({
  method: 'post',
  path: '/reports/confirm',
  tags: ['reports'],
  summary: 'Массово «Подтвердить» во вкладке «Ожидают подтверждения»',
  middleware: [requirePermission('repConfirm')] as const,
  request: { body: body(ReportBatchConfirmRequest) },
  responses: batchResponses('Нет права «Подтверждать сдачу отчётов»'),
});

export function confirmReportsHandler(
  deps: ApiDeps,
): RouteHandler<typeof confirmReportsRoute, AppEnv> {
  return async (c) => {
    const { note, items } = c.req.valid('json');
    const result = await run(deps, c, (tx, ctx) => confirmReports(tx, items, note, ctx));
    return c.json(result, 200);
  };
}

const bulk = { 'application/json': { schema: ReportBulkResult } };

export const notRequiredReportsRoute = createRoute({
  method: 'post',
  path: '/reports/not-required',
  tags: ['reports'],
  summary: 'Массово «Не требуется»',
  middleware: [requirePermission('changeStatus')] as const,
  request: { body: body(ReportBulkNotRequiredRequest) },
  responses: {
    ...batchResponses(STATUS_RIGHT),
    200: {
      description:
        'Сколько отмечено и сколько пропущено (прежняя версия, уже «Не требуется», сдан окончательно)',
      content: bulk,
    },
  },
});

/**
 * Массовое «Не требуется» у выбранных (доработки 05.12.2026, П5, П7; прототип v195 repNaDlg): право
 * «Менять статус сдачи» и область «Свои» — у каждого отчёта, пропуски считает сервер.
 */
export function notRequiredReportsHandler(
  deps: ApiDeps,
): RouteHandler<typeof notRequiredReportsRoute, AppEnv> {
  return async (c) => {
    const { items } = c.req.valid('json');
    const result = await run(deps, c, (tx, ctx) => markReportsNotRequired(tx, items, ctx));
    return c.json(result, 200);
  };
}

export const responsibleReportsRoute = createRoute({
  method: 'post',
  path: '/reports/responsible',
  tags: ['reports'],
  summary: 'Массово «Сменить ответственного»',
  middleware: [requirePermission('assign')] as const,
  request: { body: body(ReportBulkResponsibleRequest) },
  responses: {
    ...batchResponses('Нет права «Назначать отчёты контрагентам»'),
    200: {
      description:
        'Сколько изменено и сколько пропущено (прежняя версия, контрагент в архиве, уже этот сотрудник)',
      content: bulk,
    },
    400: { description: 'Нет такого сотрудника или он отключён', content: error },
  },
});

/**
 * Массово «Сменить ответственного» (доработки 05.12.2026, П9; прототип v195 repRespDlg): сотрудник —
 * действующий своей организации, право «Назначать отчёты контрагентам» и область «Свои» — у каждого
 * отчёта; пропуски считает сервер.
 */
export function responsibleReportsHandler(
  deps: ApiDeps,
): RouteHandler<typeof responsibleReportsRoute, AppEnv> {
  return async (c) => {
    const { items, responsibleEmployeeId } = c.req.valid('json');
    const result = await run(deps, c, async (tx, ctx) => {
      await checkResponsible(tx, responsibleEmployeeId);
      return changeReportsResponsible(tx, items, responsibleEmployeeId, ctx);
    });
    return c.json(result, 200);
  };
}

export const fixReportRoute = route(
  '/reports/{id}/fix',
  '«На исправление»',
  ['repConfirm'],
  ReportFixRequest,
  oneResponses(CONFIRM_RIGHT, 'отчёт не ждёт подтверждения'),
);

/** «На исправление» (ТЗ: старший бухгалтер возвращает отчёт с обязательной причиной). */
export function fixReportHandler(deps: ApiDeps): RouteHandler<typeof fixReportRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version, reason } = c.req.valid('json');
    let queued: string[] = [];
    const r = await run(deps, c, async (tx, ctx) => {
      const fixed = await returnReportForFix(tx, id, reason, { ...ctx, version });
      const by = subjectOf(c).employeeId;
      queued = await queueTelegramEvents(deps, tx, await fixEvent(deps, tx, ctx, id, reason, by));
      return fixed;
    });
    await flushEvents(deps, orgContextOf(c).orgId, queued);
    return c.json({ id: r.id, version: r.version }, 200);
  };
}

/**
 * «На исправление» — ответственному в Telegram с причиной (ТЗ «Подтверждение сдачи: возврат «На
 * исправление» — ответственному, с причиной»; прототип: «… получит сообщение в Telegram»).
 */
async function fixEvent(
  deps: ApiDeps,
  tx: Tx,
  ctx: ReportConfirmContext,
  id: string,
  reason: string,
  by: string,
): Promise<TelegramEvent[]> {
  const facts = await reportMessageFacts(tx, id);
  if (!facts?.responsibleId || facts.responsibleId === by) return [];
  const item = {
    type: facts.typeShort,
    period: periodFull(
      { period: facts.period, start: facts.periodStart, days: facts.termDays },
      ctx.t,
    ),
    contractor: facts.contractorName,
  };
  return [
    {
      kind: 'report_fix',
      to: facts.responsibleId,
      by,
      template: 'tgFix',
      values: {
        отчёт: ctx.t('telegram.item.report', item),
        причина: reason,
        автор: await employeeShortName(tx, by),
      },
      link: 'reports',
      bell: reportBell(id, { ...item, contractorId: facts.contractorId }, reason),
      // Кнопки отчёта под сообщением: «Сдан», «Открыть» (поток Т, задача Т2; прототип `tgFixMsg`).
      ...(await fixView(deps, id, tx)),
    },
  ];
}

/** Шаг без окна из меню и шкалы. */
function stepRoute<P extends string>(path: P, summary: string, refused: string) {
  return route(
    path,
    summary,
    ['changeStatus'],
    ReportStepRequest,
    oneResponses(STATUS_RIGHT, refused),
  );
}

export const startReportRoute = stepRoute(
  '/reports/{id}/start',
  '«Взять в работу»',
  'отчёт не в «К сдаче»',
);
export const rejectReportRoute = stepRoute(
  '/reports/{id}/reject',
  '«Требует исправления»: орган не принял отчёт',
  'отчёт не сдан',
);
export const notRequiredReportRoute = stepRoute(
  '/reports/{id}/not-required',
  '«Не требуется»',
  'отчёт уже «Не требуется» или сдан и подтверждён',
);

/** Шаг отчёта по версии: новая версия записи. */
async function stepOf(
  deps: ApiDeps,
  c: Context<AppEnv>,
  id: string,
  version: number,
  to: ReportStep,
) {
  const r = await run(deps, c, (tx, ctx) => setReportStep(tx, id, to, { ...ctx, version }));
  return { id: r.id, version: r.version };
}

export const startReportHandler =
  (deps: ApiDeps): RouteHandler<typeof startReportRoute, AppEnv> =>
  async (c) =>
    c.json(
      await stepOf(deps, c, c.req.valid('param').id, c.req.valid('json').version, 'in_progress'),
      200,
    );
export const rejectReportHandler =
  (deps: ApiDeps): RouteHandler<typeof rejectReportRoute, AppEnv> =>
  async (c) =>
    c.json(
      await stepOf(deps, c, c.req.valid('param').id, c.req.valid('json').version, 'needs_fix'),
      200,
    );
export const notRequiredReportHandler =
  (deps: ApiDeps): RouteHandler<typeof notRequiredReportRoute, AppEnv> =>
  async (c) =>
    c.json(
      await stepOf(deps, c, c.req.valid('param').id, c.req.valid('json').version, 'not_required'),
      200,
    );

export const rollbackReportRoute = route(
  '/reports/{id}/rollback',
  'Откат статуса отчёта на шаг назад',
  ['repView', 'rollback'],
  ReportRollbackRequest,
  oneResponses(
    'Нет права «Просматривать отчёты» или «Откат статусов»',
    'откатывать некуда или сначала — уточнённая версия',
  ),
);

/** Откат (ТЗ «Откат статуса»: право «Откат статусов», причина обязательна, запись в историю). */
export function rollbackReportHandler(
  deps: ApiDeps,
): RouteHandler<typeof rollbackReportRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version, to, reason } = c.req.valid('json');
    const r = await run(deps, c, (tx, ctx) =>
      rollbackReport(tx, id, { to, reason }, { ...ctx, version }),
    );
    return c.json({ id: r.id, version: r.version }, 200);
  };
}

export const reportAmountRoute = route(
  '/reports/{id}/amount',
  '«Указать сумму»',
  ['changeSum'],
  ReportAmountRequest,
  oneResponses('Нет права «Менять сумму к уплате»', 'у вида нет суммы или отчёт «Не требуется»'),
);

/** «Указать сумму» (ТЗ «Сумма к уплате»: вручную, 0 — нулевой отчёт, «Повторять эту сумму»). */
export function reportAmountHandler(deps: ApiDeps): RouteHandler<typeof reportAmountRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version, ...input } = c.req.valid('json');
    const r = await run(deps, c, (tx, ctx) =>
      setReportAmount(tx, id, input, { ...ctx, version, texts: repeatTexts(ctx) }),
    );
    return c.json({ id: r.id, version: r.version }, 200);
  };
}
