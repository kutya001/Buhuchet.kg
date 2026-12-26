import { createRoute, z, type RouteHandler } from '@hono/zod-openapi';
import {
  archiveRestOf,
  changesPast,
  serviceImpact,
  changeService,
  ContractorArchivedError,
  feeOwedTotal,
  lockContractor,
  readContractorFields,
  type ContractorFields,
  ContractorNotArchivedError,
  ContractorOneOffError,
  ContractorRegularError,
  getContractor,
  getContractorService,
  orgMenuSettings,
  ServiceRefusedError,
  toOneoffImpact,
  withOrgContext,
  type ContractorServiceRecord,
  type ServiceAction,
  type ServiceEffect as DbServiceEffect,
  type ServiceTexts,
  type Tx,
  tariffEntriesOf,
  reregLinks,
} from '@buhuchet/db';
import {
  CONTRACTOR_MESSAGES,
  canSeeContractor,
  hasPermission,
  SERVICE_NEXT_ONLY,
  SERVICE_PAST_MESSAGES,
  tariffAt,
  periodsText,
  plannedPause,
  plannedResume,
  RecordNotFoundError,
  SERVICE_MESSAGES,
  skippedMonths,
  infoWhatText,
  monthLabelGen,
  type AccessSubject,
  type ServiceRefusal,
  type Translate,
} from '@buhuchet/domain';
import {
  ArchiveContractorsRequest,
  ArchiveContractorsResult,
  ContractorService,
  ContractorServiceSaved,
  ContractorUnarchived,
  PauseServiceRequest,
  ResumeServiceRequest,
  ServiceImpactRequest,
  ServiceImpactResult,
  RollbackPauseRequest,
  ServiceVersionRequest,
  ToOneoffImpact,
  ToOneoffRequest,
  ToRegularRequest,
  UnarchiveContractorRequest,
  Uuid,
} from '@buhuchet/shared';
import type { SQL } from 'drizzle-orm';
import type { Context } from 'hono';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail, versionedSaveResponses } from '../../errors';
import { finScopeOf } from '../money/common';
import { orgContextOf, requirePermission } from '../../middleware/access';
import { notFound } from './card';
import {
  checkContractor,
  contractorOut,
  error,
  feeVisible,
  ownEmployeeOf,
  requireSeats,
  scopeSqlOf,
  subjectOf,
  todayOf,
  translateOf,
} from './common';

/*
 * Обслуживание контрагента (задача 2.12; ТЗ «Остановка и возобновление обслуживания», «Непостоянные
 * контрагенты»; прототип cpActions, pauseDlg, resumeDlg, unpauseCp, rollbackDlg('svc'), archiveDlg,
 * unarchiveCp, toRegularDlg). Права: приостановка и возобновление — «Приостанавливать контрагентов»;
 * отмена запланированной приостановки — оно же и «Откат статусов»; откат действующей приостановки
 * шагом назад на шкале — «Откат статусов» (как у других шкал); архив и возврат — «Отправлять в архив
 * и удалять контрагентов»; перевод разового в постоянное — «Создавать и изменять контрагентов»,
 * постоянного в разовые — оно же и «Приостанавливать контрагентов». Всё —
 * в области «Свои / Все контрагенты» (вне области — «не найден»).
 */

const IdParam = z.object({ id: Uuid });

/** Причины «Истории статусов», которые пишет система, — из словаря. */
export const serviceTextsOf = (t: Translate): ServiceTexts => ({
  pausedFrom: t('svc.hist.paused_from'),
  pausedFromResume: t('svc.hist.paused_from_resume'),
  pauseReason: t('svc.hist.pause_reason'),
  resumedFrom: t('svc.hist.resumed_from'),
  regularFrom: t('svc.hist.regular_from'),
  oneoffFrom: t('svc.hist.oneoff_from'),
  reportOneoff: t('svc.hist.report_oneoff'),
  reportPaused: t('svc.hist.report_paused'),
  reportArchived: t('svc.hist.report_archived'),
  reportResumed: t('svc.hist.report_resumed'),
  reportFilled: t('svc.hist.report_filled'),
  planCancelled: (month, fields, names) =>
    `${t('since.hist.cancelled', { month: monthLabelGen(month), what: infoWhatText(fields, names, t) })}. ${t('since.hist.archived')}`,
});

/** Обслуживание для ответа: периоды словами, запланированное, пропущенные месяцы. */
function serviceOut(r: ContractorServiceRecord, today: string): ContractorService {
  const month = today.slice(0, 7);
  const subject = { archived: r.status === 'archived', periods: r.periods };
  const paused = r.status !== 'archived' && r.kind === 'regular';
  return {
    id: r.id,
    kind: r.kind,
    status: r.status,
    periods: r.periods,
    periodsText: periodsText(r.periods),
    offMonths: r.offMonths,
    month,
    plannedPause: r.kind === 'regular' ? plannedPause(subject, month) : null,
    plannedResume: r.kind === 'regular' ? plannedResume(subject, month) : null,
    skipped: paused ? skippedMonths(r.periods, month) : [],
    statusHistory: r.history.map((h) => ({ ...h, at: h.at.toISOString() })),
    version: r.version,
  };
}

async function readService(tx: Tx, id: string, today: string) {
  const r = await getContractorService(tx, id, undefined);
  if (!r) notFound();
  return serviceOut(r, today);
}

/** Поле окна, к которому относится отказ правила (400); остальные отказы — состояние (409). */
const REFUSAL_FIELD: Partial<Record<ServiceRefusal, string>> = {
  service_month_in_past: 'from',
  service_resume_before_pause: 'resume',
  service_fill_not_skipped: 'fill',
  service_oneoff_too_late: 'from',
  service_month_paid: 'from',
  service_before_start: 'from',
  service_month_in_future: 'from',
  service_still_served: 'from',
};

/** У «Возобновить» месяц возобновления — поле «С какого месяца». */
const RESUME_FIELD: Partial<Record<ServiceRefusal, string>> = {
  ...REFUSAL_FIELD,
  service_resume_before_pause: 'from',
};

/**
 * Прошлый месяц (версия 223, П2): кроме права на само действие — «Менять журнал тарифов» (начисления меняются задним
 * числом) и причина. `reason: null` — окно ещё только показывает «Что изменится».
 */
export function checkPast(
  action: ServiceAction,
  subject: AccessSubject,
  today: string,
  reason: string | null,
): void {
  if (!changesPast(action, today.slice(0, 7))) return;
  if (!hasPermission(subject, 'tariff')) {
    apiFail(403, 'service_past_right', SERVICE_PAST_MESSAGES.service_past_right);
  }
  if (reason === '') {
    apiFail(400, 'service_past_reason', SERVICE_PAST_MESSAGES.service_past_reason, {
      field: 'reason',
    });
  }
}

/** Отказы правил и состояния контрагента — ответом API; `fields` — поле окна по отказу. */
export function serviceFail(err: unknown, fields = REFUSAL_FIELD): never {
  if (err instanceof ServiceRefusedError) {
    const field = fields[err.code];
    if (field) apiFail(400, err.code, SERVICE_MESSAGES[err.code], { field });
    apiFail(409, err.code, SERVICE_MESSAGES[err.code]);
  }
  if (err instanceof ContractorArchivedError) {
    apiFail(409, 'contractor_archived', 'Контрагент в архиве — сначала верните его из архива');
  }
  if (err instanceof ContractorOneOffError) {
    apiFail(
      409,
      'service_oneoff',
      'У разового контрагента нет приостановки — сначала переведите его в постоянное обслуживание',
    );
  }
  if (err instanceof ContractorNotArchivedError) {
    apiFail(409, 'contractor_not_archived', 'Контрагент не в архиве');
  }
  if (err instanceof ContractorRegularError) {
    apiFail(409, 'contractor_regular', 'Контрагент уже на постоянном обслуживании');
  }
  if (err instanceof RecordNotFoundError && err.entity === 'contractor') notFound();
  throw err;
}

/** Выполнить действие с одним контрагентом и ответить обслуживанием и тем, что стало с отчётами. */
async function run(
  deps: ApiDeps,
  c: Context<AppEnv>,
  id: string,
  version: number | null,
  action:
    ServiceAction | ((tx: Tx, subject: AccessSubject, t: Translate) => Promise<ServiceAction>),
  fields = REFUSAL_FIELD,
): Promise<{ service: ContractorService; effect: DbServiceEffect }> {
  const subject = subjectOf(c);
  const today = todayOf(deps);
  const t = await translateOf(deps);
  const scope = scopeSqlOf(subject);
  return withOrgContext(deps.db, orgContextOf(c), async (tx) => {
    try {
      const a = typeof action === 'function' ? await action(tx, subject, t) : action;
      checkPast(a, subject, today, 'reason' in a ? (a.reason ?? '') : '');
      const effect = await changeService(tx, id, a, {
        today,
        scope,
        version,
        texts: serviceTextsOf(t),
      });
      return { service: await readService(tx, id, today), effect };
    } catch (err) {
      serviceFail(err, fields);
    }
  });
}

const savedResponses = (ok: string) =>
  ({
    200: {
      description: ok,
      content: { 'application/json': { schema: ContractorServiceSaved } },
    },
    400: {
      description: 'Неверные данные: месяц в прошлом, возобновление не позже паузы',
      content: error,
    },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Нет права на действие', content: error },
    ...versionedSaveResponses,
    404: { description: 'Нет такого контрагента или он вне области сотрудника', content: error },
    409: {
      description:
        'Запись изменена другим пользователем; контрагент в архиве, разовый или действие не подходит к обслуживанию сейчас',
      content: error,
    },
  }) as const;

export const getServiceRoute = createRoute({
  method: 'get',
  path: '/contractors/{id}/service',
  tags: ['contractors'],
  summary: 'Обслуживание контрагента: статус, периоды, запланированное, история статусов',
  middleware: [requirePermission('cpView')] as const,
  request: { params: IdParam },
  responses: {
    200: {
      description: 'Обслуживание для карточки',
      content: { 'application/json': { schema: ContractorService } },
    },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Нет права «Видеть контрагентов»', content: error },
    404: { description: 'Нет такого контрагента или он вне области сотрудника', content: error },
  },
});

/** Блок «Статус обслуживания» карточки (прототип contractor-card: pill, «Периоды обслуживания», шкала). */
export function getServiceHandler(deps: ApiDeps): RouteHandler<typeof getServiceRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const scope = scopeSqlOf(subjectOf(c));
    const out = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      const r = await getContractorService(tx, id, scope);
      if (!r) notFound();
      return serviceOut(r, todayOf(deps));
    });
    return c.json(out, 200);
  };
}

export const pauseServiceRoute = createRoute({
  method: 'post',
  path: '/contractors/{id}/pause',
  tags: ['contractors'],
  summary: 'Приостановить обслуживание',
  middleware: [requirePermission('cpView'), requirePermission('cpPause')] as const,
  request: {
    params: IdParam,
    body: { required: true, content: { 'application/json': { schema: PauseServiceRequest } } },
  },
  responses: savedResponses(
    'Обслуживание приостановлено с месяца; несданные отчёты за месяцы паузы — «Не требуется»',
  ),
});

/**
 * «Приостановить» (прототип pauseDlg): с месяца не раньше идущего, возобновление — необязательно и
 * позже, причина — в историю. Приостановка с идущего месяца сразу меняет статус; будущая — когда
 * наступит месяц (задача по расписанию).
 */
export function pauseServiceHandler(deps: ApiDeps): RouteHandler<typeof pauseServiceRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const out = await run(deps, c, id, body.version, {
      kind: 'pause',
      from: body.from,
      resume: body.resume,
      reason: body.reason,
      past: true,
    });
    return c.json(out, 200);
  };
}

export const resumeServiceRoute = createRoute({
  method: 'post',
  path: '/contractors/{id}/resume',
  tags: ['contractors'],
  summary: 'Возобновить обслуживание или изменить месяц возобновления',
  middleware: [requirePermission('cpView'), requirePermission('cpPause')] as const,
  request: {
    params: IdParam,
    body: { required: true, content: { 'application/json': { schema: ResumeServiceRequest } } },
  },
  responses: savedResponses(
    'Обслуживание возобновится с месяца; отчёты за него и дальше создаются, «Не требуется» от приостановки возвращаются',
  ),
});

/**
 * «Возобновить» и «Изменить возобновление: сейчас с …» (прототип resumeDlg): у запланированной
 * приостановки — только позже её начала (docs/deviations.md п. В-13).
 */
export function resumeServiceHandler(
  deps: ApiDeps,
): RouteHandler<typeof resumeServiceRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const out = await run(
      deps,
      c,
      id,
      body.version,
      { kind: 'resume', from: body.from, reason: body.reason, past: true },
      RESUME_FIELD,
    );
    return c.json(out, 200);
  };
}

export const cancelPauseRoute = createRoute({
  method: 'post',
  path: '/contractors/{id}/pause/cancel',
  tags: ['contractors'],
  summary: 'Отменить запланированную приостановку',
  middleware: [
    requirePermission('cpView'),
    requirePermission('cpPause'),
    requirePermission('rollback'),
  ] as const,
  request: {
    params: IdParam,
    body: { required: true, content: { 'application/json': { schema: ServiceVersionRequest } } },
  },
  responses: savedResponses(
    'Запланированная приостановка и её возобновление отменены, обслуживание идёт без перерыва',
  ),
});

/**
 * «Отменить приостановку» (ТЗ «Откат приостановки»; прототип unpauseCp): только с правом «Откат
 * статусов» — без него пункт виден, но недоступен.
 */
export function cancelPauseHandler(deps: ApiDeps): RouteHandler<typeof cancelPauseRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version } = c.req.valid('json');
    return c.json(await run(deps, c, id, version, { kind: 'cancel_pause' }), 200);
  };
}

export const rollbackPauseRoute = createRoute({
  method: 'post',
  path: '/contractors/{id}/pause/rollback',
  tags: ['contractors'],
  summary: 'Откатить действующую приостановку',
  middleware: [requirePermission('cpView'), requirePermission('rollback')] as const,
  request: {
    params: IdParam,
    body: { required: true, content: { 'application/json': { schema: RollbackPauseRequest } } },
  },
  responses: savedResponses(
    'Приостановка откачена шагом назад на шкале; за отмеченные пропущенные месяцы досозданы отчёты',
  ),
});

/**
 * Откат действующей приостановки (ТЗ «Уже действующую приостановку можно откатить шагом назад на
 * шкале…»; прототип rollbackDlg('svc')): причина обязательна, `fill` — отмеченные пропущенные месяцы.
 */
export function rollbackPauseHandler(
  deps: ApiDeps,
): RouteHandler<typeof rollbackPauseRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const fill = [...new Set(body.fill)].sort();
    return c.json(
      await run(deps, c, id, body.version, { kind: 'rollback', reason: body.reason, fill }),
      200,
    );
  };
}

export const toRegularRoute = createRoute({
  method: 'post',
  path: '/contractors/{id}/to-regular',
  tags: ['contractors'],
  summary: 'Перевести разового контрагента в постоянное обслуживание',
  middleware: [requirePermission('cpView'), requirePermission('createCp')] as const,
  request: {
    params: IdParam,
    body: { required: true, content: { 'application/json': { schema: ToRegularRequest } } },
  },
  responses: savedResponses(
    'Контрагент на постоянном обслуживании с месяца: период, режим и ставка обслуживания',
  ),
});

/**
 * «Перевести в постоянное обслуживание» (ТЗ «Разового контрагента можно перевести в постоянное
 * обслуживание: тогда заполняются тариф и виды отчётов»; прототип toRegularDlg): ставка с месяца
 * начала — обязательна тому, кто видит плату за обслуживание, остальным недоступна; виды отчётов
 * экран выбирает следующим шагом («Подбор отчётов»).
 */
export function toRegularHandler(deps: ApiDeps): RouteHandler<typeof toRegularRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const out = await run(deps, c, id, body.version, async (tx, subject, t) => {
      const row = await lockContractor(tx, id, scopeSqlOf(subject));
      if (!row) notFound();
      if (row.kind !== 'oneoff' || row.serviceStatus === 'archived') {
        // Отказ состояния — тем же ответом, что у правил обслуживания.
        return { kind: 'to_regular', from: body.from, tariff: null };
      }
      const fee = await feeVisible(tx, orgContextOf(c).orgId, subject);
      if (!fee && body.tariff) {
        apiFail(
          403,
          'forbidden',
          'Стоимость обслуживания задаёт тот, кто видит плату за обслуживание',
        );
      }
      // Первую ставку задаёт тот, кто видит плату; прежнюю ставку бывшего постоянного меняет только право
      // «Менять журнал тарифов», как у остальных методов ставки: без него она остаётся.
      // ОТКЛОНЕНИЕ: docs/deviations.md#О-243
      const kept =
        fee && !hasPermission(subject, 'tariff')
          ? tariffAt(await tariffEntriesOf(tx, [id]), body.from)
          : null;
      if (
        kept &&
        body.tariff &&
        (kept.amount !== body.tariff.amount || kept.period !== body.tariff.period)
      ) {
        apiFail(403, 'forbidden', 'Чтобы изменить прежнюю ставку, нужно право на журнал тарифов');
      }
      if (fee && !body.tariff && !kept) {
        apiFail(400, 'tariff_required', CONTRACTOR_MESSAGES.tariff_required, { field: 'tariff' });
      }
      // Постоянный контрагент проверяется как при сохранении карточки: режим из справочника и сверка
      // с ГКЭД (запрет режима, вопрос о праве на режим).
      const before = await readContractorFields(tx, row);
      const next: ContractorFields = {
        ...before,
        kind: 'regular',
        ...(body.regimeCode !== undefined ? { regimeCode: body.regimeCode } : {}),
      };
      const confirmation = await checkContractor(tx, next, {
        before: { id, fields: before },
        gkedConfirm: body.gkedConfirm ?? false,
        employeeId: subject.employeeId,
        ownEmployeeId: ownEmployeeOf(subject),
        today: todayOf(deps),
        t,
      });
      return {
        kind: 'to_regular',
        from: body.from,
        ...(body.regimeCode !== undefined ? { regimeCode: body.regimeCode } : {}),
        gkedConfirmation: confirmation,
        tariff: body.tariff ? { ...body.tariff, note: t('svc.regular.tariff_note') } : null,
      };
    });
    return c.json(out, 200);
  };
}

export const toOneoffImpactRoute = createRoute({
  method: 'get',
  path: '/contractors/{id}/to-oneoff',
  tags: ['contractors'],
  summary: '«Что изменится», если перевести контрагента в разовые',
  middleware: [
    requirePermission('cpView'),
    requirePermission('createCp'),
    requirePermission('cpPause'),
  ] as const,
  request: { params: IdParam },
  responses: {
    200: {
      description: 'Отчёты и долг для следующего и идущего месяца',
      content: { 'application/json': { schema: ToOneoffImpact } },
    },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Нет права на действие', content: error },
    404: {
      description: 'Нет такого постоянного контрагента или он вне области сотрудника',
      content: error,
    },
  },
});

/** Окно «Перевести в разовые» до сохранения (прототип v222 `onceImpact`); долг — тому, кто видит плату. */
export function toOneoffImpactHandler(
  deps: ApiDeps,
): RouteHandler<typeof toOneoffImpactRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const subject = subjectOf(c);
    const ctx = orgContextOf(c);
    const out = await withOrgContext(deps.db, ctx, async (tx) => {
      const r = await toOneoffImpact(tx, id, { today: todayOf(deps), scope: scopeSqlOf(subject) });
      if (!r) notFound();
      return { ...r, debt: (await feeVisible(tx, ctx.orgId, subject)) ? r.debt : null };
    });
    return c.json(out, 200);
  };
}

export const toOneoffRoute = createRoute({
  method: 'post',
  path: '/contractors/{id}/to-oneoff',
  tags: ['contractors'],
  summary: 'Перевести постоянного контрагента в разовые',
  middleware: [
    requirePermission('cpView'),
    requirePermission('createCp'),
    requirePermission('cpPause'),
  ] as const,
  request: {
    params: IdParam,
    body: { required: true, content: { 'application/json': { schema: ToOneoffRequest } } },
  },
  responses: savedResponses(
    'Контрагент разовый с месяца; начисления, долг и отчёты за месяцы обслуживания остаются',
  ),
});

/**
 * «Перевести в разовые» (доработки 25.12.2026, часть 2, П2; прототип v222 `toOneoffDo`): обслуживание заканчивается
 * месяцем раньше `from`, отчёты за следующие периоды — «Не требуется», прошлое не меняется.
 */
export function toOneoffHandler(deps: ApiDeps): RouteHandler<typeof toOneoffRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { from, reason, version } = c.req.valid('json');
    const out = await run(deps, c, id, version, async (tx, subject) => {
      // Об оплате говорим только тому, кто видит плату (как у даты начала, docs/deviations.md п. О-73).
      if (!(await feeVisible(tx, orgContextOf(c).orgId, subject))) {
        const r = await toOneoffImpact(tx, id, {
          today: todayOf(deps),
          scope: scopeSqlOf(subject),
        });
        if (r?.options.find((x) => x.from === from)?.blocked) {
          apiFail(400, 'service_next_only', SERVICE_NEXT_ONLY, { field: 'from' });
        }
      }
      return { kind: 'to_oneoff', from, reason };
    });
    return c.json(out, 200);
  };
}

export const archiveContractorsRoute = createRoute({
  method: 'post',
  path: '/contractors/archive',
  tags: ['contractors'],
  summary: 'Отправить в архив одного или нескольких контрагентов',
  middleware: [requirePermission('cpView'), requirePermission('cpArchive')] as const,
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: ArchiveContractorsRequest } },
    },
  },
  responses: {
    200: {
      description:
        'Отправлены в архив; несданные отчёты за периоды после текущего месяца — «Не требуется»',
      content: { 'application/json': { schema: ArchiveContractorsResult } },
    },
    400: { description: 'Неверные данные', content: error },
    401: { description: 'Нет входа', content: error },
    403: {
      description: 'Нет права «Отправлять в архив и удалять контрагентов»',
      content: error,
    },
    404: {
      description: 'Кого-то из контрагентов нет или он вне области сотрудника',
      content: error,
    },
  },
});

/**
 * «В архив» из меню карточки и выбранным в списке (ТЗ «Контрагента нельзя удалить, если по нему есть
 * отчёты; его можно отправить в архив»; прототип archiveDlg): все или никто; уже архивные пропускаются.
 * Остаток денег при архивировании решают задачи денег (2.20, 2.21).
 */
/**
 * Остаток денег у отправленных в архив (задача 2.20; прототип archiveDlg): при «Учёте оплаты налогов»
 * свободный остаток контрагентов в области группы «Финансовые операции». Сумму видит тот, кто видит
 * деньги контрагентов (строже прототипа, docs/deviations.md п. В-23); строки окна «Остаток денег у
 * архивных контрагентов» — с правом «Распоряжаться остатком при архивировании».
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#В-23
async function archiveRest(
  tx: Tx,
  orgId: string,
  subject: AccessSubject,
  ids: readonly string[],
): Promise<ArchiveContractorsResult['rest']> {
  if (!ids.length) return null;
  if (!hasPermission(subject, 'finView') && !hasPermission(subject, 'money')) return null;
  const settings = await orgMenuSettings(tx, orgId);
  if (!settings.features.taxpay) return null;
  const rest = await archiveRestOf(tx, ids, finScopeOf(subject));
  if (!rest.length) return null;
  return {
    total: rest.reduce((a, x) => a + x.free, 0),
    items: hasPermission(subject, 'archiveRest') ? rest : null,
  };
}

export function archiveContractorsHandler(
  deps: ApiDeps,
): RouteHandler<typeof archiveContractorsRoute, AppEnv> {
  return async (c) => {
    const { ids, end, reason } = c.req.valid('json');
    const subject = subjectOf(c);
    const today = todayOf(deps);
    const action: ServiceAction = { kind: 'archive', ...(end ? { end } : {}), reason };
    checkPast(action, subject, today, reason);
    const texts = serviceTextsOf(await translateOf(deps));
    const scope = scopeSqlOf(subject);
    const ctx = orgContextOf(c);
    const out = await withOrgContext(deps.db, ctx, async (tx) => {
      const result = { archived: 0, skipped: 0, notRequired: 0 };
      const archived: string[] = [];
      for (const id of [...new Set(ids)].sort()) {
        try {
          const effect = await changeService(tx, id, action, {
            today,
            scope,
            version: null,
            texts,
          });
          result.archived++;
          result.notRequired += effect.notRequired;
          archived.push(id);
        } catch (err) {
          if (err instanceof ContractorArchivedError) {
            result.skipped++;
            continue;
          }
          serviceFail(err);
        }
      }
      return {
        ...result,
        rest: await archiveRest(tx, ctx.orgId, subject, archived),
        debt: (await feeVisible(tx, ctx.orgId, subject))
          ? await feeOwedTotal(tx, archived, today)
          : null,
      };
    });
    return c.json(out, 200);
  };
}

/** «Что изменится» у одного контрагента; отказ правила — в `refusal`. */
export async function serviceImpactItem(
  tx: Tx,
  cp: { id: string; name: string; responsibleId: string | null },
  action: ServiceAction,
  o: { orgId: string; subject: AccessSubject; today: string; t: Translate },
): Promise<ServiceImpactResult['items'][number]> {
  const { subject, today } = o;
  const fee = await feeVisible(tx, o.orgId, subject);
  // Названия сданных отчётов — тем, кто видит отчёты этого контрагента.
  const seen =
    hasPermission(subject, 'repView') &&
    canSeeContractor(subject, 'reports', { responsibleEmployeeId: cp.responsibleId });
  const head = { id: cp.id, name: cp.name };
  try {
    const r = await serviceImpact(tx, cp.id, action, {
      today,
      scope: scopeSqlOf(subject),
      texts: serviceTextsOf(o.t),
    });
    return {
      ...head,
      refusal: null,
      fee: fee ? r.fee : null,
      notRequired: r.reports.notRequired,
      restored: r.reports.restored + r.reports.created,
      overdue: r.reports.overdue,
      submitted: seen ? r.submitted : [],
    };
  } catch (err) {
    if (!(err instanceof ServiceRefusedError)) throw err;
    return {
      ...head,
      refusal: err.code,
      fee: null,
      notRequired: 0,
      restored: 0,
      overdue: 0,
      submitted: [],
    };
  }
}

export const serviceImpactRoute = createRoute({
  method: 'post',
  path: '/contractors/service-impact',
  tags: ['contractors'],
  summary: '«Что изменится» от приостановки, возобновления, архива и возврата — без сохранения',
  middleware: [requirePermission('cpView')] as const,
  request: {
    body: { required: true, content: { 'application/json': { schema: ServiceImpactRequest } } },
  },
  responses: {
    200: {
      description: 'Начисления, долг, аванс и отчёты по каждому контрагенту',
      content: { 'application/json': { schema: ServiceImpactResult } },
    },
    400: { description: 'Неверные данные', content: error },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Нет права на действие или на прошлый месяц', content: error },
    404: {
      description: 'Кого-то из контрагентов нет или он вне области сотрудника',
      content: error,
    },
  },
});

/**
 * «Что изменится» (версия 223, П2): права — те же, что у самого действия; считает то же действие в отменённой
 * транзакции. Плату видит тот, кто видит её в карточке. Отказ правила — у своего контрагента, остальные считаются.
 */
export function serviceImpactHandler(
  deps: ApiDeps,
): RouteHandler<typeof serviceImpactRoute, AppEnv> {
  return async (c) => {
    const body = c.req.valid('json');
    const subject = subjectOf(c);
    const need = body.kind === 'archive' || body.kind === 'unarchive' ? 'cpArchive' : 'cpPause';
    if (!hasPermission(subject, need)) apiFail(403, 'forbidden', 'Нет права на это действие');
    const today = todayOf(deps);
    const action: ServiceAction =
      body.kind === 'pause'
        ? { kind: 'pause', from: body.from, resume: body.resume, reason: '', past: true }
        : body.kind === 'resume'
          ? { kind: 'resume', from: body.from, past: true }
          : body.kind === 'archive'
            ? { kind: 'archive', end: body.end }
            : { kind: 'unarchive', from: body.from };
    checkPast(action, subject, today, null);
    const t = await translateOf(deps);
    const scope = scopeSqlOf(subject);
    const ctx = orgContextOf(c);
    const out = await withOrgContext(deps.db, ctx, async (tx) => {
      const items: ServiceImpactResult['items'] = [];
      for (const id of [...new Set(body.ids)].sort()) {
        const row = await getContractor(tx, id, { scope, today });
        if (!row) notFound();
        try {
          items.push(
            await serviceImpactItem(
              tx,
              { id, name: row.name, responsibleId: row.responsible?.id ?? null },
              action,
              { orgId: ctx.orgId, subject, today, t },
            ),
          );
        } catch (err) {
          if (body.kind === 'archive' && err instanceof ContractorArchivedError) continue;
          serviceFail(err);
        }
      }
      return { items };
    });
    return c.json(out, 200);
  };
}

export const unarchiveContractorRoute = createRoute({
  method: 'post',
  path: '/contractors/{id}/unarchive',
  tags: ['contractors'],
  summary: 'Вернуть контрагента из архива',
  middleware: [requirePermission('cpView'), requirePermission('cpArchive')] as const,
  request: {
    params: IdParam,
    body: {
      required: true,
      content: {
        'application/json': {
          schema: UnarchiveContractorRequest,
        },
      },
    },
  },
  responses: {
    ...savedResponses(''),
    200: {
      description:
        'Контрагент возвращён: обслуживание с текущего месяца, отчёты по действующим назначениям; ответ — карточка',
      content: { 'application/json': { schema: ContractorUnarchived } },
    },
    409: {
      description:
        'Запись изменена другим пользователем; контрагент не в архиве; в пакете нет свободных мест (`no_seats`)',
      content: error,
    },
  },
});

/** Название новой карточки перерегистрации: она не в архиве и доступна сотруднику. */
async function activeNextName(tx: Tx, id: string, scope: SQL | undefined): Promise<string | null> {
  const { next } = await reregLinks(tx, id, scope);
  return next && !next.archived ? next.name : null;
}

/**
 * «Вернуть из архива» (ТЗ: «назначения и отчёты продолжают создаваться с текущего периода… после
 * возврата система показывает, сколько открытых отчётов»; прототип unarchiveCp). Ответ — карточка
 * (`ContractorSaved`): форма «Новый контрагент» после него закрывается, карточку откроет задача 2.11
 * (docs/decisions.md п. А-5); версия — необязательна (форма знает только номер найденного по ИНН).
 */
export function unarchiveContractorHandler(
  deps: ApiDeps,
): RouteHandler<typeof unarchiveContractorRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version, from, reason } = c.req.valid('json');
    const subject = subjectOf(c);
    const ctx = orgContextOf(c);
    const today = todayOf(deps);
    const action: ServiceAction = { kind: 'unarchive', ...(from ? { from } : {}), reason };
    checkPast(action, subject, today, reason);
    const t = await translateOf(deps);
    const out = await withOrgContext(deps.db, ctx, async (tx) => {
      // Возвращённый из архива снова занимает место в пакете (доработки 20.11.2026, блок 3, пункт 1;
      // прототип unarchiveCp → seatOk).
      await requireSeats(tx, today, 1, subject, t);
      try {
        const effect = await changeService(tx, id, action, {
          today,
          scope: scopeSqlOf(subject),
          version: version ?? null,
          texts: serviceTextsOf(t),
        });
        const card = await getContractor(tx, id, { scope: undefined, today });
        return {
          ...(await contractorOut(tx, card!, {
            fee: await feeVisible(tx, ctx.orgId, subject),
            t,
            today,
          })),
          notices: [],
          // Статусы контрагента не меняются — сроки отчётов не пересчитываются.
          redued: 0,
          since: null,
          service: await readService(tx, id, today),
          effect,
          // «Новая карточка этого контрагента: …» — после перерегистрации (версия 223, П6).
          nextCard: await activeNextName(tx, id, scopeSqlOf(subject)),
        };
      } catch (err) {
        serviceFail(err);
      }
    });
    return c.json(out, 200);
  };
}
