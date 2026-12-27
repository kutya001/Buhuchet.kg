import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  aiUsersOfRoles,
  confirmSubmittedWhileOff,
  confirmWaitingReports,
  countInWorkReports,
  countWaitingReports,
  getOrgPolicy,
  getRole,
  liveAiAccess,
  liveAiActs,
  lockOrgSettings,
  orgIsDemo,
  orgPolicyHistory,
  orgRoleOptions,
  resetAiFast,
  resetInWorkReports,
  schema,
  setCpNotice,
  setStaffWeekDay,
  updateWithHistory,
  withOrgContext,
  type OrgPolicyRecord,
  type Tx,
} from '@buhuchet/db';
import {
  aiAccessChanges,
  aiActsChanges,
  CONFIRM_WAIT_DAYS_MESSAGE,
  cpNoticeDays,
  featureChangeProblem,
  isValidConfirmWaitDays,
  isValidRemindDays,
  normalizePageSections,
  normalizeRemindDays,
  RecordChangedError,
  RecordNotFoundError,
  REMIND_DAYS_MESSAGE,
  sameHistoryValue,
  toHistoryValue,
  weekDayOf,
  formatText,
  type AiActsChange,
  type Feature,
} from '@buhuchet/domain';
import {
  OrgPolicy,
  OrgPolicyHistory,
  OrgRoleOptions,
  OrgWaitingReports,
  UpdateOrgPolicyRequest,
} from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiError, apiFail, versionedSaveResponses } from '../../errors';
import { orgContextOf, requireEmployee, requirePermission } from '../../middleware/access';
import { serverTexts } from '../l10n/texts';
import { putBell } from '../telegram/bell';
import { error } from './profile';

const { orgSettings } = schema;

/** Учётная политика для ответа API: моменты — строкой ISO. */
function orgPolicyBody(p: OrgPolicyRecord): OrgPolicy {
  return {
    features: p.features,
    taskConfirm: p.taskConfirm,
    reportConfirm: p.reportConfirm,
    confirmWaitDays: p.confirmWaitDays,
    payBeforeSubmit: p.payBeforeSubmit,
    inWorkStatus: p.inWorkStatus,
    partialPay: p.partialPay,
    remindDays: p.remindDays,
    pageSections: p.pageSections,
    timezone: p.timezone,
    overdueRepeat: p.overdueRepeat,
    telegramActions: p.telegramActions,
    cpTgPay: p.cpTgPay,
    cpTgDebt: p.cpTgDebt,
    cpFilesUpload: p.cpFilesUpload,
    extApi: p.extApi,
    dashLinks: p.dashLinks,
    aiEnabled: p.aiEnabled,
    aiAccess: p.aiAccess,
    aiFast: p.aiFast,
    aiActs: p.aiActs,
    aiDayLimit: p.aiDayLimit,
    aiChat: p.aiChat,
    digestTime: p.digestTime,
    weekDay: p.weekDay,
    cpPayDays: p.cpPayDays,
    cpPayAt: p.cpPayAt,
    cpFeeDays: p.cpFeeDays,
    cpFeeAt: p.cpFeeAt,
    cpDebtWeekDay: p.cpDebtWeekDay,
    defaultRoleId: p.defaultRoleId,
    defaultRoleName: p.defaultRoleName,
    audit: {
      createdAt: p.audit.createdAt.toISOString(),
      createdBy: p.audit.createdBy,
      updatedAt: p.audit.updatedAt.toISOString(),
      updatedBy: p.audit.updatedBy,
    },
    version: p.version,
  };
}

export const getOrgPolicyRoute = createRoute({
  method: 'get',
  path: '/org/policy',
  tags: ['org'],
  summary: 'Учётная политика и настройки организации',
  middleware: [requireEmployee] as const,
  responses: {
    200: {
      description: 'Учётная политика',
      content: { 'application/json': { schema: OrgPolicy } },
    },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Не сотрудник организации', content: error },
  },
});

/** Учётную политику видят все сотрудники; менять её может только владелец (ТЗ «Моя организация»). */
export function getOrgPolicyHandler(deps: ApiDeps): RouteHandler<typeof getOrgPolicyRoute, AppEnv> {
  return async (c) => {
    const ctx = orgContextOf(c);
    const policy = await withOrgContext(deps.db, ctx, (tx) => getOrgPolicy(tx, ctx.orgId));
    if (!policy) throw new RecordNotFoundError('org_settings', ctx.orgId);
    return c.json(orgPolicyBody(policy), 200);
  };
}

export const orgRoleOptionsRoute = createRoute({
  method: 'get',
  path: '/org/role-options',
  tags: ['org'],
  summary: 'Роли для поля «Роль по умолчанию для новых сотрудников»',
  middleware: [requirePermission('org')] as const,
  responses: {
    200: {
      description: 'Роли организации без роли владельца',
      content: { 'application/json': { schema: OrgRoleOptions } },
    },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Нет права «Настройки и учётная политика»', content: error },
  },
});

/**
 * Варианты «Роли по умолчанию» (прототип modules/org.js, st-role) — тому, кто меняет настройки; без
 * права «Сотрудники и роли» список ролей ему иначе не получить. Остальные видят только выбранную роль
 * (`defaultRoleName` в учётной политике).
 */
export function orgRoleOptionsHandler(
  deps: ApiDeps,
): RouteHandler<typeof orgRoleOptionsRoute, AppEnv> {
  return async (c) => {
    const ctx = orgContextOf(c);
    const items = await withOrgContext(deps.db, ctx, (tx) => orgRoleOptions(tx));
    return c.json({ items }, 200);
  };
}

export const orgWaitingReportsRoute = createRoute({
  method: 'get',
  path: '/org/policy/waiting-reports',
  tags: ['org'],
  summary:
    'Сколько отчётов ждут подтверждения и сколько «В работе» — для вопросов «Выключить подтверждение сдачи?» и «Выключить статус «В работе»?»',
  middleware: [requirePermission('org')] as const,
  responses: {
    200: {
      description: 'Число отчётов организации, ждущих подтверждения, и отчётов «В работе»',
      content: { 'application/json': { schema: OrgWaitingReports } },
    },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Нет права «Настройки и учётная политика»', content: error },
  },
});

/**
 * Числа для вопросов «Выключить подтверждение сдачи?» (прототип modules/org.js, repConfSet) и
 * «Выключить статус «В работе»?» (прототип v195 polSave) — тому, кто меняет учётную политику:
 * выключение меняет все отчёты организации, поэтому и числа — по всем, а не по области «Свои».
 */
export function orgWaitingReportsHandler(
  deps: ApiDeps,
): RouteHandler<typeof orgWaitingReportsRoute, AppEnv> {
  return async (c) => {
    const ctx = orgContextOf(c);
    const body = await withOrgContext(deps.db, ctx, async (tx) => ({
      count: await countWaitingReports(tx),
      inWork: await countInWorkReports(tx),
    }));
    return c.json(body, 200);
  };
}

export const updateOrgPolicyRoute = createRoute({
  method: 'patch',
  path: '/org/policy',
  tags: ['org'],
  summary: 'Сохранить учётную политику и настройки: функции, подтверждения, дни напоминаний, …',
  middleware: [requirePermission('org')] as const,
  request: {
    body: { required: true, content: { 'application/json': { schema: UpdateOrgPolicyRequest } } },
  },
  responses: {
    200: {
      description: 'Учётная политика после правки',
      content: { 'application/json': { schema: OrgPolicy } },
    },
    400: {
      description:
        'Функция нужна другой, включённой, или требует выключенную; дни вне 1–60 или 1–30; ' +
        'роль по умолчанию — не роль организации или роль владельца; день недельной сводки вне 1–7; ' +
        'у «К оплате» и «Оплаты за обслуживание» нет ни одного дня, день вне 1–5 или время не «ЧЧ:ММ»; ' +
        '«Внешний доступ по API» в демо-организации',
      content: error,
    },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Нет права «Настройки и учётная политика»', content: error },
    ...versionedSaveResponses,
  },
});

/** Новое значение, только если оно отличается от текущего (иначе — не трогать и не писать в историю). */
function changed<T>(next: T | undefined, current: T): T | undefined {
  if (next === undefined) return undefined;
  return sameHistoryValue(toHistoryValue(next), toHistoryValue(current)) ? undefined : next;
}

/**
 * Учётная политика и настройки (прототип modules/org.js, renderOrg → policy и settings). Функции
 * включаются и выключаются по правилам прототипа: нельзя выключить нужную другой включённой функции и
 * включить функцию без той, что ей нужна (`featureChangeProblem`); отключённая функция пропадает из
 * меню у всех со следующего запроса, данные не удаляются. Каждое изменение — в историю учётной
 * политики: что изменено, было → стало, кто, когда. При выключении «Сдача отчётов требует
 * подтверждения» ждущие подтверждения отчёты считаются подтверждёнными с записью в их «Истории
 * статусов», а в истории политики — сколько их (ТЗ; прототип repConfSet; задача 2.14); при включении
 * сданные без подтверждения отмечаются «Сдан, когда подтверждение было выключено» и его не ждут.
 */
export function updateOrgPolicyHandler(
  deps: ApiDeps,
): RouteHandler<typeof updateOrgPolicyRoute, AppEnv> {
  return async (c) => {
    const body = c.req.valid('json');
    if (body.remindDays && !isValidRemindDays(body.remindDays)) {
      return c.json(apiError('remind_days_invalid', REMIND_DAYS_MESSAGE), 400);
    }
    if (body.confirmWaitDays !== undefined && !isValidConfirmWaitDays(body.confirmWaitDays)) {
      return c.json(apiError('confirm_wait_days_invalid', CONFIRM_WAIT_DAYS_MESSAGE), 400);
    }
    // «Действия из Telegram» (поток Т, задача Т1; прототип modules/org.js `#st-tgact`) меняет только
    // владелец: право «Настройки и учётная политика» метода — только у владельца.
    const ctx = orgContextOf(c);
    const policy = await withOrgContext(deps.db, ctx, async (tx) => {
      // Строка политики — FOR UPDATE до подтверждения ждущих и сброса отчётов «В работе»: действия с
      // отчётами и деньгами читают её FOR KEY SHARE и ждут сохранения (docs/deviations.md п. О-148).
      await lockOrgSettings(tx, ctx.orgId);
      const current = await getOrgPolicy(tx, ctx.orgId);
      if (!current) throw new RecordNotFoundError('org_settings', ctx.orgId);
      // Устаревшая версия — 409 сразу, до подтверждения ждущих отчётов, которые всё равно откатятся.
      if (current.version !== body.version) {
        throw new RecordChangedError('org_settings', ctx.orgId, current.version);
      }
      // Правила проверяются по прочитанной записи; если её успели изменить, updateWithHistory ниже
      // ответит 409 по версии под блокировкой и правка не сохранится.
      const features: Record<Feature, boolean> | undefined = body.features && {
        ...current.features,
        ...body.features,
      };
      if (features) {
        const problem = featureChangeProblem(current.features, features);
        if (problem) apiFail(400, problem.code, problem.message, { feature: problem.feature });
      }
      // «Внешний доступ по API» (Витрина данных, блок 5, пункт 9; прототип v155 `dmApiMount`): меняет
      // только владелец (право «Настройки и учётная политика» — только у него), в демо-организации —
      // никто: она открыта всем (выключатель там недоступен, токены не выпускаются).
      if (
        body.extApi !== undefined &&
        body.extApi !== current.extApi &&
        (await orgIsDemo(tx, ctx.orgId))
      ) {
        apiFail(400, 'ext_api_demo', 'В демо-версии токены не выпускаются');
      }
      // «Дашборды по ссылке» (доработки 11.12.2026, блок 5, пункт 10; прототип v207 `dlMount`): так же —
      // только владелец, в демо-организации никто (там ссылки не выдаются).
      if (
        body.dashLinks !== undefined &&
        body.dashLinks !== current.dashLinks &&
        (await orgIsDemo(tx, ctx.orgId))
      ) {
        apiFail(400, 'dash_links_demo', 'В демо-версии ссылки не выдаются');
      }
      // «Что доступно ИИ» (доработки 25.12.2026, П1): настройка роли, которой уже нет, не хранится.
      const aiAccess = body.aiAccess && (await liveAiAccess(tx, body.aiAccess));
      const aiActs = body.aiActs && (await liveAiActs(tx, body.aiActs));
      if (body.defaultRoleId !== undefined && body.defaultRoleId !== current.defaultRoleId) {
        const role = await getRole(tx, body.defaultRoleId);
        if (!role) apiFail(400, 'role_not_found', 'Роль не найдена');
        if (role.isOwner) {
          apiFail(400, 'default_role_owner', 'Роль владельца не бывает ролью по умолчанию');
        }
      }
      // Выключили подтверждение — ждущие отчёты считаются подтверждёнными, число — в той же записи
      // истории политики: «…: выключено; считаются подтверждёнными: N» (прототип repConfSet).
      const confirmed =
        current.reportConfirm && body.reportConfirm === false
          ? await confirmWaitingReports(tx, (await serverTexts(deps))('report.reason.confirm_off'))
          : 0;
      // Выключили «Статус «В работе» у отчётов» — такие отчёты становятся «К сдаче» с записью в их
      // «Истории статусов», в истории политики — сколько их (доработки 05.12.2026, П3; прототип v195
      // polDiff).
      const inWorkReports =
        current.inWorkStatus && body.inWorkStatus === false
          ? await resetInWorkReports(tx, (await serverTexts(deps))('report.reason.work_st_off'))
          : 0;
      // День недельной сводки (блок «Telegram-уведомления», пакет 14.11.2026): хранится строкой
      // «staff_week» таблицы org_telegram_notices, а в историю и версию — запись учётной политики, как
      // «Час напоминаний»: одна версия на весь блок, устаревшая правка — 409.
      const weekDay =
        body.weekDay !== undefined && body.weekDay !== current.weekDay
          ? weekDayOf(body.weekDay)
          : undefined;
      // Строки «К оплате» и «Оплата за обслуживание» (поток К, этап 2; прототип v115 pgTgNoticeMount):
      // дни, время и день напоминания о долге — строки «cp_pay» и «cp_fee» той же таблицы; в историю и
      // версию — так же запись учётной политики. Дни — по порядку строки от «за 5».
      const cp = {
        cpPayDays: changed(body.cpPayDays && cpNoticeDays(body.cpPayDays), current.cpPayDays),
        cpPayAt: changed(body.cpPayAt, current.cpPayAt),
        cpFeeDays: changed(body.cpFeeDays && cpNoticeDays(body.cpFeeDays), current.cpFeeDays),
        cpFeeAt: changed(body.cpFeeAt, current.cpFeeAt),
        cpDebtWeekDay: changed(
          body.cpDebtWeekDay === undefined ? undefined : weekDayOf(body.cpDebtWeekDay),
          current.cpDebtWeekDay,
        ),
      };
      const cpChanges = (Object.keys(cp) as (keyof typeof cp)[])
        .filter((field) => cp[field] !== undefined)
        .map((field) => ({ field, from: current[field], to: cp[field] }));
      // «Доступы для ИИ, роль «Бухгалтер»: «Отчёты» — читать: нет»: имя роли — на день правки.
      const roleNames =
        aiAccess || aiActs
          ? new Map(
              (
                await tx.select({ id: schema.roles.id, name: schema.roles.name }).from(schema.roles)
              ).map((r) => [r.id, r.name]),
            )
          : new Map<string, string>();
      const aiLines = (aiAccess ? aiAccessChanges(current.aiAccess, aiAccess) : []).map(
        ({ key, ...line }) => ({ ...line, role: roleNames.get(key) ?? null }),
      );
      // «Что ИИ может менять» (П13): действие, роли было и стало — именами на день правки.
      const actChanges = aiActs ? aiActsChanges(current.aiActs, aiActs) : [];
      const names = (ids: readonly string[]) => ids.map((id) => roleNames.get(id) ?? id);
      const actLines = actChanges.map((x) => ({
        act: x.act,
        from: names(x.from),
        to: names(x.to),
      }));
      await updateWithHistory(tx, {
        table: orgSettings,
        entity: 'org_settings',
        key: orgSettings.orgId,
        id: ctx.orgId,
        version: body.version,
        patch: {
          features: changed(features, current.features),
          taskConfirm: body.taskConfirm,
          reportConfirm: body.reportConfirm,
          confirmWaitDays: body.confirmWaitDays,
          payBeforeSubmit: body.payBeforeSubmit,
          inWorkStatus: body.inWorkStatus,
          partialPay: body.partialPay,
          remindDays: changed(
            body.remindDays && normalizeRemindDays(body.remindDays),
            current.remindDays,
          ),
          pageSections: changed(
            body.pageSections && normalizePageSections(body.pageSections),
            current.pageSections,
          ),
          timezone: body.timezone,
          overdueRepeat: body.overdueRepeat,
          telegramActions: body.telegramActions,
          cpTgPay: body.cpTgPay,
          cpTgDebt: body.cpTgDebt,
          cpFilesUpload: body.cpFilesUpload,
          extApi: body.extApi,
          dashLinks: body.dashLinks,
          aiEnabled: body.aiEnabled,
          aiAccess: changed(aiAccess, current.aiAccess),
          aiFast: body.aiFast,
          aiActs: changed(aiActs, current.aiActs),
          aiDayLimit: body.aiDayLimit,
          aiChat: body.aiChat,
          digestTime: changed(body.digestTime, current.digestTime),
          defaultRoleId: body.defaultRoleId,
        },
        changes: [
          ...(confirmed ? [{ field: 'confirmedReports', to: confirmed }] : []),
          ...(inWorkReports ? [{ field: 'inWorkReports', to: inWorkReports }] : []),
          ...(weekDay !== undefined
            ? [{ field: 'weekDay', from: current.weekDay, to: weekDay }]
            : []),
          ...cpChanges,
          ...(aiLines.length ? [{ field: 'aiAccessLines', to: aiLines }] : []),
          ...(actLines.length ? [{ field: 'aiActLines', to: actLines }] : []),
        ],
      });
      // Владелец запретил «Делать сразу» — у всех снова «Просить подтверждение» (прототип `aiOrgMount`).
      if (current.aiFast && body.aiFast === false) await resetAiFast(tx);
      if (actChanges.length)
        await tellNewActs(deps, tx, actChanges, current.version + 1, c.get('session')!.userId);
      if (weekDay !== undefined) await setStaffWeekDay(tx, ctx.orgId, weekDay);
      if (cp.cpPayDays !== undefined || cp.cpPayAt !== undefined) {
        await setCpNotice(tx, ctx.orgId, 'cp_pay', {
          days: cp.cpPayDays ?? current.cpPayDays,
          at: cp.cpPayAt ?? current.cpPayAt,
        });
      }
      if (
        cp.cpFeeDays !== undefined ||
        cp.cpFeeAt !== undefined ||
        cp.cpDebtWeekDay !== undefined
      ) {
        await setCpNotice(tx, ctx.orgId, 'cp_fee', {
          days: cp.cpFeeDays ?? current.cpFeeDays,
          at: cp.cpFeeAt ?? current.cpFeeAt,
          weekDay: cp.cpDebtWeekDay ?? current.cpDebtWeekDay,
        });
      }
      // Включили — сданные без подтверждения его не ждут (прототип repConfSet).
      if (!current.reportConfirm && body.reportConfirm === true) {
        await confirmSubmittedWhileOff(
          tx,
          (await serverTexts(deps))('report.reason.confirm_was_off'),
        );
      }
      return (await getOrgPolicy(tx, ctx.orgId))!;
    });
    return c.json(orgPolicyBody(policy), 200);
  };
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** «ИИ теперь может: …» — сотрудникам роли, которой открыли действие, если ИИ у них подключён (П13). */
async function tellNewActs(
  deps: ApiDeps,
  tx: Tx,
  changes: readonly AiActsChange[],
  version: number,
  byUserId: string,
): Promise<void> {
  const opened = changes.map((x) => ({
    act: x.act,
    roles: x.to.filter((id) => !x.from.includes(id)),
  }));
  // Самому себе не пишем: кто открыл, тот и знает.
  const users = (await aiUsersOfRoles(tx, [...new Set(opened.flatMap((x) => x.roles))])).filter(
    (u) => u.userId !== byUserId,
  );
  if (!users.length) return;
  const text = await serverTexts(deps);
  await putBell(
    tx,
    users.map(({ userId, roleId }) => ({
      userId,
      kind: 'other' as const,
      event: 'ai_act',
      target: { kind: 'ai_act' as const, id: userId },
      text: formatText(text('ai.act.bell'), {
        что: opened
          .filter((x) => x.roles.includes(roleId))
          .map((x) => lowerFirst(text(`ai.act.${x.act}`)))
          .join(', '),
      }),
      eventKey: `ai_act:${version}:${userId}`,
    })),
    deps.clock.now(),
  );
}

export const orgPolicyHistoryRoute = createRoute({
  method: 'get',
  path: '/org/policy/history',
  tags: ['org'],
  summary: '«История изменений учётной политики»: что изменено, было → стало, кто, когда',
  middleware: [requireEmployee] as const,
  responses: {
    200: {
      description: 'Записи истории, сначала новые',
      content: { 'application/json': { schema: OrgPolicyHistory } },
    },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Не сотрудник организации', content: error },
  },
});

/** История учётной политики — как блок прототипа: последние 100 записей и общее число. */
export function orgPolicyHistoryHandler(
  deps: ApiDeps,
): RouteHandler<typeof orgPolicyHistoryRoute, AppEnv> {
  return async (c) => {
    const ctx = orgContextOf(c);
    const { total, items } = await withOrgContext(deps.db, ctx, (tx) =>
      orgPolicyHistory(tx, ctx.orgId),
    );
    const body: OrgPolicyHistory = {
      total,
      items: items.map((h) => ({
        at: h.at.toISOString(),
        actor: h.actor,
        action: h.action,
        changes: h.changes,
        reason: h.reason,
      })),
    };
    return c.json(body, 200);
  };
}
