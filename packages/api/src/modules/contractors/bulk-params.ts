import { randomInt } from 'node:crypto';
import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  applyBulkParams,
  bulkParamContractors,
  employeeActive,
  orgMenuSettings,
  releaseRateLimit,
  takeRateLimit,
  withOrgContext,
  type RateLimit,
} from '@buhuchet/db';
import {
  CONTRACTOR_MESSAGES,
  CP_PARAM_RULES,
  CP_PARAMS,
  cpParamMissing,
  cpParamShown,
  cpParamsCounts,
  cpParamsPlan,
  cpParamValue,
  FEE_MESSAGES,
  FILE_MESSAGES,
  hasPermission,
  MONEY_MESSAGES,
  RecordNotFoundError,
  SERVICE_MESSAGES,
  type CpParamFeature,
} from '@buhuchet/domain';
import { CpBulkParamsRequest, CpBulkParamsResult } from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { orgContextOf, requirePermission } from '../../middleware/access';
import { notFound } from './card';
import { error, scopeSqlOf, subjectOf, todayOf, translateOf } from './common';
import { serviceFail, serviceTextsOf } from './service';

/*
 * «Изменить параметры» у выбранных контрагентов (доработки 03.12.2026, часть Б, П2; прототип v189
 * `cpParamsDlg`, `cpParamDefs`): право «Массово изменять параметры контрагентов» и у каждого
 * выбранного параметра — его собственное право, как в карточке; параметр выключенной функции
 * организации — отказ. Контрагенты — все в области группы «Контрагенты», иначе отказ целиком и ничего
 * не меняется. Что изменится и кто пропускается — правила `cpParamsPlan` домена, общие с окном.
 */

/** Новый код доступа страницы: 6 случайных цифр (прототип `pgNewCode`, как «Включить страницу»). */
const newPageCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

/** Функция организации выключена — отказ с её кодом. */
const FEATURE_OFF: Record<CpParamFeature, { code: string; text: string }> = {
  taxpay: { code: 'taxpay_off', text: MONEY_MESSAGES.taxpay_off },
  fee: { code: 'fee_off', text: FEE_MESSAGES.fee_off },
  cppage: {
    code: 'cppage_off',
    text: 'Функция «Страница контрагента по ссылке» выключена в учётной политике',
  },
  files: { code: 'files_off', text: FILE_MESSAGES.files_off },
};

/**
 * «Применить» одного пользователя: одно одновременно и не больше 60 за час — запись до 500 контрагентов
 * идёт одной транзакцией и держит соединение и блокировки строк (как проверка загрузки списком). «Далее»
 * только читает — без слота. Не отпущенное (сбой процесса) перестаёт мешать через 5 минут.
 */
export const CP_PARAMS_RATE_LIMIT: RateLimit = {
  kind: 'cp_bulk_params',
  max: 60,
  windowSeconds: 3600,
  leaseSeconds: 300,
};

async function withApplySlot<T>(deps: ApiDeps, userId: string, run: () => Promise<T>) {
  const slot = await takeRateLimit(deps.db, CP_PARAMS_RATE_LIMIT, userId);
  if (!slot.ok) {
    if (slot.reason === 'busy') apiFail(429, 'cp_params_busy', 'Предыдущее изменение ещё идёт');
    apiFail(429, 'cp_params_limit', 'Слишком много изменений параметров за час');
  }
  try {
    return await run();
  } finally {
    await releaseRateLimit(deps.db, CP_PARAMS_RATE_LIMIT, userId, slot.ticket).catch(
      (err: unknown) => deps.logger.error({ err }, 'изменение параметров контрагентов не отпущено'),
    );
  }
}

export const bulkParamsRoute = createRoute({
  method: 'post',
  path: '/contractors/bulk-params',
  tags: ['contractors'],
  summary: '«Изменить параметры» у выбранных контрагентов: что изменится и запись',
  middleware: [requirePermission('cpView'), requirePermission('cpBulk')] as const,
  request: {
    body: { required: true, content: { 'application/json': { schema: CpBulkParamsRequest } } },
  },
  responses: {
    200: {
      description:
        'Сколько выбрано, скольким изменится (у `apply` — изменилось), строки «Что изменится» и пропущенные с причиной',
      content: { 'application/json': { schema: CpBulkParamsResult } },
    },
    400: {
      description:
        'Неверные данные: пусто, повторы, больше 500, нечего менять, нет месяца приостановки или он в прошлом, нет такого сотрудника или он заблокирован',
      content: error,
    },
    401: { description: 'Нет входа', content: error },
    403: {
      description:
        'Нет права «Массово изменять параметры контрагентов» или права выбранного параметра; функция параметра выключена',
      content: error,
    },
    404: {
      description:
        'Кого-то из контрагентов нет или он вне области сотрудника — не меняется ни один',
      content: error,
    },
    409: { description: 'Контрагент изменён одновременно с записью', content: error },
    429: {
      description: '«Применить»: идёт прежнее изменение пользователя или за час их уже 60',
      content: error,
    },
  },
});

/**
 * «Далее» (без `apply`) — «Что изменится» и «Пропускаются»; «Применить» (`apply`) — всё одной
 * транзакцией: контрагенты заблокированы, план считается заново по свежим данным и записывается; в
 * истории каждого изменения — «массовое изменение».
 */
export function bulkParamsHandler(deps: ApiDeps): RouteHandler<typeof bulkParamsRoute, AppEnv> {
  return async (c) => {
    const { ids, values, month, apply } = c.req.valid('json');
    const subject = subjectOf(c);
    const today = todayOf(deps);
    const current = today.slice(0, 7);
    const chosen = CP_PARAMS.filter((p) => cpParamValue(p, values) !== null);
    // Параметр без своего права в окне закрыт (прототип `miss`) — сервер отказывает целиком.
    for (const param of chosen) {
      const missing = cpParamMissing(param, (p) => hasPermission(subject, p));
      if (missing.length) {
        apiFail(403, 'forbidden', 'Нет права на это действие', { param, missing });
      }
    }
    if (values.svc === 'pause' && (!month || month < current)) {
      apiFail(400, 'service_month_in_past', SERVICE_MESSAGES.service_month_in_past, {
        field: 'month',
      });
    }
    const t = apply ? await translateOf(deps) : null;
    const scope = scopeSqlOf(subject);
    const ctx = orgContextOf(c);
    const run = () =>
      withOrgContext(deps.db, ctx, async (tx) => {
        const { features } = await orgMenuSettings(tx, ctx.orgId);
        for (const param of chosen) {
          if (cpParamShown(param, (f) => features[f])) continue;
          const off = CP_PARAM_RULES[param].features.find((f) => !features[f])!;
          apiFail(403, FEATURE_OFF[off].code, FEATURE_OFF[off].text, { param });
        }
        if (values.resp) {
          const active = await employeeActive(tx, values.resp);
          if (active === null) {
            apiFail(400, 'validation_failed', 'Нет такого сотрудника', { field: 'resp' });
          }
          if (!active) {
            apiFail(400, 'responsible_inactive', CONTRACTOR_MESSAGES.responsible_inactive, {
              field: 'resp',
            });
          }
        }
        let cs;
        try {
          cs = await bulkParamContractors(tx, ids, scope, apply);
        } catch (err) {
          if (err instanceof RecordNotFoundError) notFound();
          throw err;
        }
        const plan = cpParamsPlan(cs, values, current);
        if (apply && plan.change.size) {
          try {
            await applyBulkParams(tx, {
              contractors: cs,
              change: plan.change,
              values,
              pauseFrom: month ?? current,
              today,
              scope,
              serviceTexts: serviceTextsOf(t!),
              newCode: newPageCode,
            });
          } catch (err) {
            serviceFail(err);
          }
        }
        const names = new Map(cs.map((x) => [x.id, x.name]));
        return {
          selected: cs.length,
          changed: plan.change.size,
          counts: cpParamsCounts(plan, values),
          skipped: plan.skipped.map((s) => ({ ...s, name: names.get(s.id)! })),
          applied: apply,
        };
      });
    const body = apply ? await withApplySlot(deps, c.get('session')!.userId, run) : await run();
    return c.json(body, 200);
  };
}
