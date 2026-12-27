import { randomInt } from 'node:crypto';
import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  applyBulkParams,
  bulkParamContractors,
  employeeActive,
  FeeRefusedError,
  feeOffReportSplits,
  orgMenuSettings,
  releaseRateLimit,
  takeRateLimit,
  withOrgContext,
  type BulkParamContractor,
  type RateLimit,
  type Tx,
} from '@buhuchet/db';
import {
  CONTRACTOR_MESSAGES,
  addMonths,
  CP_FEE_MONEY,
  CP_INFO_PARAMS,
  cpInfoFields,
  isInfoParam,
  SINCE_MONTHS_AHEAD,
  type Translate,
  CP_FEE_PARAMS,
  CP_PARAM_RULES,
  CP_PARAMS,
  cpFeeChanges,
  cpFeeMoney,
  cpFeeReasonNeeded,
  cpFeeValuesProblem,
  cpParamMissing,
  cpParamShown,
  cpParamsCounts,
  cpParamsPlan,
  cpParamValue,
  feeCharge,
  feeImpact,
  FEE_MESSAGES,
  FILE_MESSAGES,
  formatText,
  hasPermission,
  MONEY_MESSAGES,
  RecordNotFoundError,
  SERVICE_MESSAGES,
  type CpParam,
  type CpParamFeature,
  type CpParamsPlan,
  type CpParamValues,
  type IsoDate,
  isMineOf,
} from '@buhuchet/domain';
import { CpBulkParamsRequest, CpBulkParamsResult } from '@buhuchet/shared';
import { createHash } from 'node:crypto';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { orgContextOf, requirePermission } from '../../middleware/access';
import { ownReportsEmployeeOf } from '../reports/common';
import { notFound } from './card';
import { error, scopeSqlOf, subjectOf, todayOf, translateOf } from './common';
import { bulkInfo, bulkInfoBlocks, bulkInfoRows } from './info-changes';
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
export const FEATURE_OFF: Record<CpParamFeature, { code: string; text: string }> = {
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

export async function withApplySlot<T>(deps: ApiDeps, userId: string, run: () => Promise<T>) {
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
        'Неверные данные: пусто, повторы, больше 500, нечего менять, нет месяца приостановки или он в прошлом, нет такого сотрудника или он заблокирован; дата начала позже сегодня или раньше 2000 года, месяц дальше 12 месяцев вперёд, нет обязательной причины',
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
    const { ids, values, month, since: from, reason, apply, check } = c.req.valid('json');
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
    const feeChosen = chosen.some((p) => (CP_FEE_PARAMS as readonly CpParam[]).includes(p));
    feeValuesCheck(values, reason, today);
    const infoChosen = chosen.some(isInfoParam);
    // «Действует с» — только у сведений; «сейчас» месяца не ждёт.
    const since = infoChosen ? (from ?? null) : null;
    const t = apply || infoChosen || values.start !== undefined ? await translateOf(deps) : null;
    if (since && since > addMonths(current, SINCE_MONTHS_AHEAD)) {
      apiFail(400, 'since_too_far', t!('err.since_too_far'), { field: 'since' });
    }
    const scope = scopeSqlOf(subject);
    const ctx = orgContextOf(c);
    // Суммы — только тому, кто видит плату за обслуживание (параметры оплаты, кроме даты начала, без этого
    // права закрыты).
    const feeSeen = hasPermission(subject, 'fee');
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
          cs = await bulkParamContractors(
            tx,
            ids,
            scope,
            apply,
            feeChosen
              ? { start: values.start ? { date: values.start, today, t: t! } : undefined }
              : undefined,
            infoChosen,
          );
        } catch (err) {
          if (err instanceof RecordNotFoundError) notFound();
          throw err;
        }
        if (infoChosen) await bulkInfoBlocks(tx, cs, chosen, values, { today, t: t! });
        const plan = cpParamsPlan(cs, values, today, since);
        const byId = new Map(cs.map((x) => [x.id, x]));
        const own = ownReportsEmployeeOf(subject);
        const preview = {
          selected: cs.length,
          changed: plan.change.size,
          counts: cpParamsCounts(plan, values),
          skipped: plan.skipped.map((s) => {
            const x = byId.get(s.id)!;
            const out = { ...s, name: x.name };
            // Месяц оплаты и сданный отчёт называем только тому, кто их видит (как «Изменить контрагента»);
            // остальным — только до какой даты можно.
            // ОТКЛОНЕНИЕ: docs/deviations.md#О-73 — прототип называет месяц оплаты и отчёт любому.
            if (s.reason === 'start_paid' && !(features.fee && feeSeen))
              return { ...out, reason: 'start_limit' as const };
            if (
              s.reason === 'start_report' &&
              !(
                hasPermission(subject, 'repView') &&
                (own === null ||
                  isMineOf(subject, x.responsibleId) ||
                  isMineOf(subject, x.startReportResponsible))
              )
            ) {
              const { report: _hidden, ...rest } = out;
              return { ...rest, reason: 'start_limit' as const };
            }
            return out;
          }),
          ...(await withInfoRows(
            tx,
            await withOffSplit(tx, feeSummary(cs, ids, plan, values, today, feeSeen), cs, values),
            cs,
            values,
            t,
          )),
        };
        const seen = planCheck(preview);
        // Данные изменились после шага проверки — ничего не пишем, шаг заново (ТЗ 10.12.2026, блок 4, п. 3).
        if (apply && check !== undefined && check !== seen) {
          return { ...preview, applied: false, check: seen, stale: true };
        }
        if (!apply) return { ...preview, applied: false, check: seen };
        if (plan.change.size) {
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
              ...(feeChosen
                ? {
                    fee: {
                      orgId: ctx.orgId,
                      reason,
                      note: t!('cp.params.fee_note'),
                      offTexts: {
                        reportOff: t!('fee.off.report_off'),
                        reportBack: t!('fee.off.report_back'),
                        taskOff: t!('fee.off.task_off'),
                      },
                    },
                  }
                : {}),
            });
          } catch (err) {
            if (err instanceof FeeRefusedError) {
              const details = { ...(err.field ? { field: err.field } : {}), ...(err.params ?? {}) };
              apiFail(err.status, err.code, formatText(FEE_MESSAGES[err.code], details), details);
            }
            serviceFail(err);
          }
          if (infoChosen) {
            const who = { orgId: ctx.orgId, today, t: t! };
            for (const x of cs) {
              const params = (plan.change.get(x.id) ?? []).filter(isInfoParam);
              if (!params.length) continue;
              await bulkInfo(
                tx,
                who,
                x.id,
                cpInfoFields(params, values, x.info!),
                since ?? current,
              );
            }
          }
        }
        return { ...preview, rows: [], rowsTotal: 0, money: null, applied: true, check: seen };
      });
    const body = apply ? await withApplySlot(deps, c.get('session')!.userId, run) : await run();
    return c.json(body, 200);
  };
}

/**
 * Отпечаток шага «Проверьте, что изменится»: всё, что видит пользователь (кому что меняется, пропуски, строки,
 * долг и «Деньги»), — у «Применить» другой отпечаток значит «данные изменились».
 */
export function planCheck(preview: object): string {
  return createHash('sha256').update(JSON.stringify(preview)).digest('base64url');
}

/** Отказ значений параметров оплаты до чтения контрагентов: дата, месяц, причина (прототип `bad`). */
function feeValuesCheck(values: CpParamValues, reason: string, today: IsoDate) {
  const problem = cpFeeValuesProblem(values, today);
  if (problem?.code === 'month_range') {
    apiFail(400, 'fee_mark_month_range', FEE_MESSAGES.fee_mark_month_range, {
      field: problem.field,
    });
  }
  if (problem) {
    apiFail(400, problem.code, CONTRACTOR_TEXTS[problem.code], { field: problem.field });
  }
  if (cpFeeReasonNeeded(values, today) && !reason) {
    apiFail(400, 'cp_params_reason', 'Укажите причину', { field: 'reason' });
  }
}

/** Тексты отказа даты начала по умолчанию (в словаре — `err.start_future`, `err.start_year`). */
export const CONTRACTOR_TEXTS = {
  start_future: 'Дата не может быть позже сегодняшней',
  start_year: 'Проверьте год',
} as const;

/**
 * У строк «Месяц без обслуживания» — сколько отчётов месяца удалится и сколько получат «Не требуется» (доработки
 * 19.12.2026, П1, долг docs/deviations.md п. О-191; прототип v209 `cpFeeDefs.off.txt`): только при отметке месяца с
 * галочкой «Не создавать отчёты за этот месяц»; у разового контрагента отчёты месяца не трогаются — нули. Число — без
 * названий отчётов: его видит каждый, кому доступен параметр (как «Не требуется: N» в окне одного контрагента).
 */
async function withOffSplit<T extends { rows: CpBulkParamsResult['rows'] }>(
  tx: Tx,
  summary: T,
  cs: readonly BulkParamContractor[],
  values: CpParamValues,
): Promise<T> {
  const off = values.off;
  if (!off?.on || off.reports === false) return summary;
  const oneOff = new Set(cs.filter((x) => x.fee?.oneOff).map((x) => x.id));
  // Разовому контрагенту отметка месяца отчётов не трогает: у него 0 и 0.
  const counted = summary.rows
    .filter((row) => row.params.includes('off') && !oneOff.has(row.id))
    .map((row) => row.id);
  const splits = await feeOffReportSplits(tx, counted, off.month, off.drop === true);
  return {
    ...summary,
    rows: summary.rows.map((row) =>
      row.params.includes('off') ? { ...row, off: splits.get(row.id) ?? { drop: 0, na: 0 } } : row,
    ),
  };
}

/** Строк «По контрагентам» в ответе — не больше (прототип `rowsM.slice(0, 200)`). */
export const CP_PARAMS_ROWS_MAX = 200;

/** Параметры со строкой «Было → станет» (прототип `txt`). */
const ROW_PARAMS: readonly CpParam[] = ['start', 'fee', 'off', 'own', ...CP_INFO_PARAMS];

/** Сведения строк «По контрагентам»: режим, форма, УГНС, размер, льготы — «было → станет». */
async function withInfoRows<T extends { rows: CpBulkParamsResult['rows'] }>(
  tx: Tx,
  summary: T,
  cs: readonly BulkParamContractor[],
  values: CpParamValues,
  t: Translate | null,
): Promise<T> {
  if (!t || !summary.rows.some((r) => r.params.some(isInfoParam))) return summary;
  const byId = new Map(cs.map((x) => [x.id, x]));
  const texts = await bulkInfoRows(
    tx,
    summary.rows.map((r) => ({ info: byId.get(r.id)!.info!, params: r.params })),
    values,
    t,
  );
  return {
    ...summary,
    rows: summary.rows.map((r, i) => (texts[i]!.length ? { ...r, info: texts[i]! } : r)),
  };
}

/**
 * «Деньги» и «По контрагентам» шага «Проверьте, что изменится» (доработки 10.12.2026, блок 1, пункт 4;
 * прототип v202 `cpParamsDlg`, шаг 2): у каждого контрагента — его правки платы сразу (`cpFeeChanges`), долг и
 * аванс до и после — общим `feeImpact`. Суммы — только с правом «Видеть плату за обслуживание».
 */
function feeSummary(
  cs: readonly BulkParamContractor[],
  ids: readonly string[],
  plan: CpParamsPlan,
  values: CpParamValues,
  today: IsoDate,
  feeSeen: boolean,
) {
  const byId = new Map(cs.map((x) => [x.id, x]));
  const order = new Map(ids.map((id, i) => [id, i]));
  const impacts = new Map<string, ReturnType<typeof feeImpact>>();
  if (feeSeen) {
    for (const [id, params] of plan.change) {
      const x = byId.get(id)!;
      if (!x.fee || !params.some((p) => CP_FEE_MONEY.includes(p as never))) continue;
      impacts.set(
        id,
        feeImpact(x.fee, cpFeeChanges(params, values, x.fee), x.feePayments ?? [], today),
      );
    }
  }
  const listed = [...plan.change]
    .filter(([, params]) => params.some((p) => ROW_PARAMS.includes(p)))
    .map(([id, params]) => ({ x: byId.get(id)!, params }))
    // Порядок — как выбраны (прототип `rowsM` идёт по выбранным).
    .sort((a, b) => order.get(a.x.id)! - order.get(b.x.id)!);
  const rows = listed.slice(0, CP_PARAMS_ROWS_MAX).map(({ x, params }) => {
    const imp = impacts.get(x.id);
    return {
      id: x.id,
      name: x.name,
      params: params.filter((p) => ROW_PARAMS.includes(p)),
      ...(params.includes('start') ? { start: x.fee!.start } : {}),
      ...(feeSeen && params.includes('fee')
        ? { tariff: x.fee!.tariffs.find((r) => r.from === values.fee!.from)?.amount ?? null }
        : {}),
      ...(feeSeen && params.includes('own') && values.own!.amount !== null
        ? { own: feeCharge(x.fee!, values.own!.month) }
        : {}),
      ...(imp ? { debt: { before: imp.debtBefore, after: imp.debtAfter } } : {}),
    };
  });
  return {
    rows,
    rowsTotal: listed.length,
    money: impacts.size ? cpFeeMoney([...impacts.values()]) : null,
  };
}
