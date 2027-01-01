import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  adminAvgWageDelete,
  adminAvgWages,
  adminAvgWageSave,
  avgWageRecords,
  adminIpSelfRateDelete,
  adminIpSelfRateSave,
  adminSectionHistory,
  listTaxOffices,
  newAvgWageKey,
  newIpSelfRateKey,
  taxOfficeCodes,
  withUserContext,
  type AdminAvgWage as WageRecord,
  type AdminIpSelfRate as RateRecord,
  type Tx,
} from '@buhuchet/db';
import {
  avgWageProblems,
  avgWageWarnings,
  bishkekDate,
  ipSelfRateProblems,
  ipSelfRateRound,
  RecordChangedError,
  RecordNotFoundError,
  type AvgWageValue,
  type IpSelfRateValue,
} from '@buhuchet/domain';
import {
  AdminAvgWages,
  AdminDictDeleteQuery,
  AdminDictHistory,
  ApiError,
  AvgWageForm,
  AvgWageKeyParam,
  AvgWageSaved,
  AvgWageUpdate,
  IpSelfRateForm,
  IpSelfRateSaved,
  IpSelfRateUpdate,
  type AdminAvgWage,
  type AdminIpSelfRate,
} from '@buhuchet/shared';
import type { Context } from 'hono';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail, versionedSaveResponses } from '../../errors';
import { requirePlatformAdmin } from '../../middleware/access';

/*
 * Админка → «Справочники платформы» → «Среднемесячная зарплата» (доработки 04.12.2026, ТЗ «Доработки
 * 04.12.2026: взнос ИП за себя…», П5; прототип v192 admin/avg-wage.js: renderAvgWage, awDlg, awRateDlg).
 * Только администратору платформы (`requirePlatformAdmin`, `withUserContext`); пишут функции базы
 * `app.admin_avg_wage_*`, `app.admin_ip_self_rate_*` — роль приложения таблицы только читает. Поля
 * проверяют правила домена (`avgWageProblems`, `ipSelfRateProblems`) — те же, что у окна; отказ поля —
 * 400 `smz_invalid` с `details.field` и `details.problem` (у `dup` записи — ещё `details.place`).
 */

const error = { 'application/json': { schema: ApiError } };
const denied = {
  401: { description: 'Нет входа', content: error },
  403: { description: 'Не администратор платформы', content: error },
} as const;
const json = <T>(schema: T) => ({ 'application/json': { schema } });
const invalid = {
  400: {
    description: 'Поле заполнено неверно: `details.field`, `details.problem`',
    content: error,
  },
};

const P = '/admin/avg-wages';
const R = '/admin/ip-self-rates';

const adminTx = <T>(deps: ApiDeps, c: Context<AppEnv>, fn: (tx: Tx) => Promise<T>) =>
  withUserContext(deps.db, c.get('session')!.userId, fn);

const wageBody = (w: WageRecord): AdminAvgWage => ({
  key: w.key,
  place: w.place,
  region: w.region,
  offices: [...w.offices],
  from: w.from,
  amount: w.amount,
  fullAmount: w.fullAmount ?? null,
  source: w.source,
  note: w.note,
  verify: w.verify,
  active: w.active,
  version: w.version,
  ips: w.ips,
});

const rateBody = (r: RateRecord): AdminIpSelfRate => ({
  key: r.key,
  from: r.from,
  rate: r.rate,
  basis: r.basis,
  note: r.note,
  verify: r.verify,
  version: r.version,
});

/** Отказ поля: 400 `smz_invalid` с полем и видом ошибки (`pdicts.smz.err.<вид>`). */
function invalidField(field: string, problem: string, extra?: Record<string, string>): never {
  return apiFail(400, 'smz_invalid', `Неверное поле ${field}: ${problem}`, {
    field,
    problem,
    ...extra,
  });
}

/* ───────────── Вкладка ───────────── */

export const adminAvgWagesRoute = createRoute({
  method: 'get',
  path: P,
  tags: ['platform-dicts'],
  summary: '«Среднемесячная зарплата»: записи, ставки взноса ИП за себя, УГНС и предупреждения',
  middleware: [requirePlatformAdmin] as const,
  responses: {
    200: { description: 'Вкладка целиком', content: json(AdminAvgWages) },
    ...denied,
  },
});

export function adminAvgWagesHandler(
  deps: ApiDeps,
): RouteHandler<typeof adminAvgWagesRoute, AppEnv> {
  return async (c) => {
    const today = bishkekDate(deps.clock.now());
    const { items, rates, offices } = await adminTx(deps, c, async (tx) => ({
      ...(await adminAvgWages(tx)),
      offices: await listTaxOffices(tx, { all: true }),
    }));
    const body: AdminAvgWages = {
      items: items.map(wageBody),
      rates: rates.map(rateBody),
      offices: offices.map((o) => ({ code: o.code, shortName: o.shortName, active: o.active })),
      warnings: avgWageWarnings(items, today),
      today,
    };
    return c.json(body, 200);
  };
}

export const avgWagesHistoryRoute = createRoute({
  method: 'get',
  path: `${P}/history`,
  tags: ['platform-dicts'],
  summary: '«История изменений» вкладки «Среднемесячная зарплата»',
  middleware: [requirePlatformAdmin] as const,
  responses: {
    200: {
      description: 'Последние записи и ставки, загрузки, сначала новые, и сколько их всего',
      content: json(AdminDictHistory),
    },
    ...denied,
  },
});

/** История вкладки (прототип pdHistHtml('smz')): записи, ставки, загрузки и откаты. */
export function avgWagesHistoryHandler(
  deps: ApiDeps,
): RouteHandler<typeof avgWagesHistoryRoute, AppEnv> {
  return async (c) => {
    const history = await adminTx(deps, c, (tx) =>
      adminSectionHistory(tx, ['smz'], 100, bishkekDate(deps.clock.now())),
    );
    const body: AdminDictHistory = {
      total: history.total,
      items: history.items.map((h) => ({ ...h, at: h.at.toISOString() })),
    };
    return c.json(body, 200);
  };
}

/* ───────────── Записи ───────────── */

/** Запись из формы; проверка — правилом домена. */
async function checkedWage(tx: Tx, key: string, form: AvgWageForm): Promise<AvgWageValue> {
  const value: AvgWageValue = {
    key,
    place: form.place.trim(),
    region: form.region.trim(),
    offices: [...new Set(form.offices)],
    from: form.from,
    amount: form.amount,
    fullAmount: form.fullAmount,
    source: form.source.trim(),
    note: form.note.trim(),
    verify: form.verify,
    active: form.active,
  };
  const [{ items }, offices] = await Promise.all([avgWageRecords(tx), taxOfficeCodes(tx)]);
  const problems = avgWageProblems(value, { all: items, offices });
  const first = Object.entries(problems)[0];
  if (first) {
    const [field, problem] = first;
    if (problem === 'dup') {
      const other = items.find(
        (x) =>
          x.key !== key &&
          x.from === value.from &&
          x.offices.some((o) => value.offices.includes(o)),
      );
      invalidField(field, problem, { place: other?.place ?? '' });
    }
    invalidField(field, problem);
  }
  return value;
}

/** Ответ сохранения записи: отказ базы «та же дата с общим УГНС» — тот же 400, что у проверки. */
async function saveWage(tx: Tx, value: AvgWageValue, version: number | null) {
  const result = await adminAvgWageSave(tx, value, version);
  if (result.ok) return result.item;
  if (result.reason === 'dup') invalidField('from', 'dup', { place: result.place });
  if (result.reason === 'office') invalidField('offices', 'office');
  if (result.reason === 'taken') throw new RecordChangedError('avg_wage', value.key, 0);
  throw new RecordChangedError('avg_wage', value.key, version ?? 0);
}

export const createAvgWageRoute = createRoute({
  method: 'post',
  path: P,
  tags: ['platform-dicts'],
  summary: '«Среднемесячная зарплата»: новая запись (и «Значение на новый год»)',
  middleware: [requirePlatformAdmin] as const,
  request: { body: { required: true, content: json(AvgWageForm) } },
  responses: {
    200: { description: 'Запись сохранена', content: json(AvgWageSaved) },
    ...invalid,
    ...denied,
  },
});

export function createAvgWageHandler(
  deps: ApiDeps,
): RouteHandler<typeof createAvgWageRoute, AppEnv> {
  return async (c) => {
    const form = c.req.valid('json');
    const item = await adminTx(deps, c, async (tx) => {
      const value = await checkedWage(tx, newAvgWageKey(), form);
      return saveWage(tx, value, null);
    });
    return c.json({ item: wageBody(item) }, 200);
  };
}

export const updateAvgWageRoute = createRoute({
  method: 'put',
  path: `${P}/{key}`,
  tags: ['platform-dicts'],
  summary: '«Среднемесячная зарплата»: изменить запись',
  middleware: [requirePlatformAdmin] as const,
  request: {
    params: AvgWageKeyParam,
    body: { required: true, content: json(AvgWageUpdate) },
  },
  responses: {
    200: { description: 'Запись сохранена', content: json(AvgWageSaved) },
    ...invalid,
    ...denied,
    ...versionedSaveResponses,
  },
});

export function updateAvgWageHandler(
  deps: ApiDeps,
): RouteHandler<typeof updateAvgWageRoute, AppEnv> {
  return async (c) => {
    const { key } = c.req.valid('param');
    const { version, ...form } = c.req.valid('json');
    const item = await adminTx(deps, c, async (tx) => {
      const now = (await avgWageRecords(tx)).items.find((x) => x.key === key);
      if (!now) throw new RecordNotFoundError('avg_wage', key);
      const value = await checkedWage(tx, key, form);
      return saveWage(tx, value, version);
    });
    return c.json({ item: wageBody(item) }, 200);
  };
}

export const deleteAvgWageRoute = createRoute({
  method: 'delete',
  path: `${P}/{key}`,
  tags: ['platform-dicts'],
  summary: '«Среднемесячная зарплата»: удалить запись',
  middleware: [requirePlatformAdmin] as const,
  request: { params: AvgWageKeyParam, query: AdminDictDeleteQuery },
  responses: {
    204: { description: 'Удалено' },
    404: { description: 'Нет такой записи', content: error },
    409: { description: 'Запись изменена другим пользователем', content: error },
    ...denied,
  },
});

export function deleteAvgWageHandler(
  deps: ApiDeps,
): RouteHandler<typeof deleteAvgWageRoute, AppEnv> {
  return async (c) => {
    const { key } = c.req.valid('param');
    const { version } = c.req.valid('query');
    await adminTx(deps, c, async (tx) => {
      const now = (await avgWageRecords(tx)).items.find((x) => x.key === key);
      if (!now) throw new RecordNotFoundError('avg_wage', key);
      const result = await adminAvgWageDelete(tx, key, version);
      if (!result.ok) throw new RecordChangedError('avg_wage', key, now.version);
    });
    return c.body(null, 204);
  };
}

/* ───────────── Ставки ───────────── */

/** Ставка из формы: округляется до сотых (прототип awRateDlg), проверка — правилом домена. */
async function checkedRate(tx: Tx, key: string | null, form: IpSelfRateForm) {
  const { rates } = await avgWageRecords(tx);
  const value: IpSelfRateValue = {
    key: key ?? newIpSelfRateKey(form.from),
    from: form.from,
    rate: Number.isFinite(form.rate) ? ipSelfRateRound(form.rate) : Number.NaN,
    basis: form.basis.trim(),
    note: form.note.trim(),
    verify: form.verify,
  };
  const problems = ipSelfRateProblems(value, rates);
  const first = Object.entries(problems)[0];
  if (first)
    invalidField(first[0], first[0] === 'from' && first[1] === 'dup' ? 'rate_dup' : first[1]);
  return { value, rates };
}

export const createIpSelfRateRoute = createRoute({
  method: 'post',
  path: R,
  tags: ['platform-dicts'],
  summary: 'Ставка взноса ИП за себя: новая ставка с даты',
  middleware: [requirePlatformAdmin] as const,
  request: { body: { required: true, content: json(IpSelfRateForm) } },
  responses: {
    200: { description: 'Ставка сохранена', content: json(IpSelfRateSaved) },
    ...invalid,
    ...denied,
  },
});

export function createIpSelfRateHandler(
  deps: ApiDeps,
): RouteHandler<typeof createIpSelfRateRoute, AppEnv> {
  return async (c) => {
    const form = c.req.valid('json');
    const rate = await adminTx(deps, c, async (tx) => {
      const { value } = await checkedRate(tx, null, form);
      const result = await adminIpSelfRateSave(tx, value, null);
      if (!result.ok) invalidField('from', 'rate_dup');
      return result.rate;
    });
    return c.json({ rate: rateBody(rate) }, 200);
  };
}

export const updateIpSelfRateRoute = createRoute({
  method: 'put',
  path: `${R}/{key}`,
  tags: ['platform-dicts'],
  summary: 'Ставка взноса ИП за себя: изменить ставку',
  middleware: [requirePlatformAdmin] as const,
  request: {
    params: AvgWageKeyParam,
    body: { required: true, content: json(IpSelfRateUpdate) },
  },
  responses: {
    200: { description: 'Ставка сохранена', content: json(IpSelfRateSaved) },
    ...invalid,
    ...denied,
    ...versionedSaveResponses,
  },
});

export function updateIpSelfRateHandler(
  deps: ApiDeps,
): RouteHandler<typeof updateIpSelfRateRoute, AppEnv> {
  return async (c) => {
    const { key } = c.req.valid('param');
    const { version, ...form } = c.req.valid('json');
    const rate = await adminTx(deps, c, async (tx) => {
      const { value, rates } = await checkedRate(tx, key, form);
      const now = rates.find((x) => x.key === key);
      if (!now) throw new RecordNotFoundError('ip_self_rate', key);
      const result = await adminIpSelfRateSave(tx, value, version);
      if (result.ok) return result.rate;
      if (result.reason === 'dup') invalidField('from', 'rate_dup');
      throw new RecordChangedError('ip_self_rate', key, now.version);
    });
    return c.json({ rate: rateBody(rate) }, 200);
  };
}

export const deleteIpSelfRateRoute = createRoute({
  method: 'delete',
  path: `${R}/{key}`,
  tags: ['platform-dicts'],
  summary: 'Ставка взноса ИП за себя: удалить ставку (последнюю — нельзя)',
  middleware: [requirePlatformAdmin] as const,
  request: { params: AvgWageKeyParam, query: AdminDictDeleteQuery },
  responses: {
    204: { description: 'Удалено' },
    404: { description: 'Нет такой ставки', content: error },
    409: {
      description: 'Последняя ставка (`smz_rate_last`) или ставка изменена другим пользователем',
      content: error,
    },
    ...denied,
  },
});

export function deleteIpSelfRateHandler(
  deps: ApiDeps,
): RouteHandler<typeof deleteIpSelfRateRoute, AppEnv> {
  return async (c) => {
    const { key } = c.req.valid('param');
    const { version } = c.req.valid('query');
    await adminTx(deps, c, async (tx) => {
      const now = (await avgWageRecords(tx)).rates.find((x) => x.key === key);
      if (!now) throw new RecordNotFoundError('ip_self_rate', key);
      const result = await adminIpSelfRateDelete(tx, key, version);
      if (result.ok) return;
      if (result.reason === 'last') {
        apiFail(409, 'smz_rate_last', 'Последнюю ставку удалить нельзя');
      }
      throw new RecordChangedError('ip_self_rate', key, now.version);
    });
    return c.body(null, 204);
  };
}
