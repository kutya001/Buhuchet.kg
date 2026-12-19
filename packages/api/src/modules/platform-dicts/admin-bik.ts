import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  adminBikRecords,
  adminBikSave,
  adminBikUsed,
  adminSectionHistory,
  listBanks,
  withUserContext,
  type AdminBikRecord,
  type Tx,
} from '@buhuchet/db';
import {
  bikProblems,
  bishkekDate,
  RecordChangedError,
  RecordNotFoundError,
  type BikValue,
} from '@buhuchet/domain';
import {
  AdminBikList,
  AdminDictHistory,
  ApiError,
  BikCreate,
  BikParam,
  BikSaved,
  BikUpdate,
  type AdminBik,
  type BikForm,
} from '@buhuchet/shared';
import type { Context } from 'hono';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail, versionedSaveResponses } from '../../errors';
import { requirePlatformAdmin } from '../../middleware/access';

/*
 * Админка → «Справочники платформы» → «БИК банков» (доработки 19.12.2026, ТЗ «Доработки 19.12.2026: …»,
 * П5; прототип v107–v108 admin/platform-dicts-bik.js: renderBik, bikDlg). Только администратору платформы
 * (`requirePlatformAdmin`, `withUserContext`); пишет функция базы `app.admin_bik_save` — роль приложения
 * справочник только читает. Удаления нет: «Закрыть БИК» и «Сделать активным» — правка статуса. Поля
 * проверяет правило домена (`bikProblems`) — то же, что у окна; отказ поля — 400 `bik_invalid` с
 * `details.field` и `details.problem`.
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

const P = '/admin/bik';

const adminTx = <T>(deps: ApiDeps, c: Context<AppEnv>, fn: (tx: Tx) => Promise<T>) =>
  withUserContext(deps.db, c.get('session')!.userId, fn);

const bikBody = (x: AdminBikRecord, used: number): AdminBik => ({
  bik: x.bik,
  swift: x.swift,
  kind: x.kind,
  name: x.name,
  address: x.address,
  status: x.status,
  successor: x.successor,
  bankCode: x.bankCode,
  note: x.note,
  version: x.version,
  used,
});

/** Отказ поля: 400 `bik_invalid` с полем и видом ошибки (`pdicts.bik.err.<поле>.<вид>`). */
function invalidField(field: string, problem: string): never {
  return apiFail(400, 'bik_invalid', `Неверное поле ${field}: ${problem}`, { field, problem });
}

/* ───────────── Вкладка ───────────── */

export const adminBikRoute = createRoute({
  method: 'get',
  path: P,
  tags: ['platform-dicts'],
  summary: '«БИК банков»: все БИК с числом счетов организаций и банковские провайдеры',
  middleware: [requirePlatformAdmin] as const,
  responses: {
    200: { description: 'Вкладка целиком', content: json(AdminBikList) },
    ...denied,
  },
});

export function adminBikHandler(deps: ApiDeps): RouteHandler<typeof adminBikRoute, AppEnv> {
  return async (c) => {
    const { items, used, banks } = await adminTx(deps, c, async (tx) => ({
      items: await adminBikRecords(tx),
      used: await adminBikUsed(tx),
      banks: await listBanks(tx, { all: true }),
    }));
    const body: AdminBikList = {
      items: items.map((x) => bikBody(x, used.get(x.bik) ?? 0)),
      banks: banks.map((b) => ({
        code: b.code,
        name: b.name,
        kind: b.kind,
        bikCode: b.bikCode,
        active: b.active,
      })),
    };
    return c.json(body, 200);
  };
}

export const bikHistoryRoute = createRoute({
  method: 'get',
  path: `${P}/history`,
  tags: ['platform-dicts'],
  summary: '«История изменений» вкладки «БИК банков»',
  middleware: [requirePlatformAdmin] as const,
  responses: {
    200: {
      description: 'Последние правки БИК и загрузки, сначала новые, и сколько их всего',
      content: json(AdminDictHistory),
    },
    ...denied,
  },
});

/** История вкладки (прототип pdHistHtml('bik')): правки, загрузки и откаты. */
export function bikHistoryHandler(deps: ApiDeps): RouteHandler<typeof bikHistoryRoute, AppEnv> {
  return async (c) => {
    const history = await adminTx(deps, c, (tx) =>
      adminSectionHistory(tx, ['bik'], 100, bishkekDate(deps.clock.now())),
    );
    const body: AdminDictHistory = {
      total: history.total,
      items: history.items.map((h) => ({ ...h, at: h.at.toISOString() })),
    };
    return c.json(body, 200);
  };
}

/* ───────────── Запись ───────────── */

/** БИК из формы, проверенный правилом домена; прежнее «Пояснение» сохраняется (в окне его нет). */
async function checkedBik(
  tx: Tx,
  bik: string,
  form: BikForm,
  now: AdminBikRecord | undefined,
): Promise<BikValue> {
  const value: BikValue = {
    bik,
    swift: form.swift.trim().toUpperCase(),
    kind: form.kind,
    name: form.name.trim(),
    address: form.address.trim(),
    status: form.status,
    successor: form.successor.trim(),
    bankCode: form.bankCode,
    note: now?.note ?? '',
  };
  const [all, banks] = await Promise.all([adminBikRecords(tx), listBanks(tx, { all: true })]);
  const problems = bikProblems(value, {
    all,
    isNew: !now,
    banks: new Set(banks.map((b) => b.code)),
  });
  const first = Object.entries(problems)[0];
  if (first) invalidField(first[0], first[1]);
  return value;
}

async function saved(tx: Tx, value: BikValue, version: number | null) {
  const result = await adminBikSave(tx, value, version);
  if (result.ok) {
    const used = await adminBikUsed(tx, value.bik);
    return { item: bikBody(result.record, used.get(value.bik) ?? 0), changed: result.changed };
  }
  if (result.reason === 'taken') invalidField('bik', 'taken');
  if (result.reason === 'bank') invalidField('bankCode', 'bank');
  if (result.reason === 'invalid') invalidField('successor', 'self');
  const now = (await adminBikRecords(tx)).find((x) => x.bik === value.bik);
  throw new RecordChangedError('bik', value.bik, now?.version ?? version ?? 0);
}

export const createBikRoute = createRoute({
  method: 'post',
  path: P,
  tags: ['platform-dicts'],
  summary: '«БИК банков»: новый БИК',
  middleware: [requirePlatformAdmin] as const,
  request: { body: { required: true, content: json(BikCreate) } },
  responses: {
    200: { description: 'БИК добавлен', content: json(BikSaved) },
    ...invalid,
    ...denied,
  },
});

export function createBikHandler(deps: ApiDeps): RouteHandler<typeof createBikRoute, AppEnv> {
  return async (c) => {
    const { bik, ...form } = c.req.valid('json');
    const body = await adminTx(deps, c, async (tx) => {
      const value = await checkedBik(tx, bik.trim(), form, undefined);
      return saved(tx, value, null);
    });
    return c.json(body, 200);
  };
}

export const updateBikRoute = createRoute({
  method: 'put',
  path: `${P}/{bik}`,
  tags: ['platform-dicts'],
  summary: '«БИК банков»: изменить, закрыть или сделать активным',
  middleware: [requirePlatformAdmin] as const,
  request: { params: BikParam, body: { required: true, content: json(BikUpdate) } },
  responses: {
    200: { description: 'БИК сохранён (или изменений нет)', content: json(BikSaved) },
    ...invalid,
    ...denied,
    ...versionedSaveResponses,
  },
});

export function updateBikHandler(deps: ApiDeps): RouteHandler<typeof updateBikRoute, AppEnv> {
  return async (c) => {
    const { bik } = c.req.valid('param');
    const { version, ...form } = c.req.valid('json');
    const body = await adminTx(deps, c, async (tx) => {
      const now = (await adminBikRecords(tx)).find((x) => x.bik === bik);
      if (!now) throw new RecordNotFoundError('bik', bik);
      const value = await checkedBik(tx, bik, form, now);
      return saved(tx, value, version);
    });
    return c.json(body, 200);
  };
}
