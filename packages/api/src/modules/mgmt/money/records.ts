import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  assignFirmAccount,
  createFirmCategory,
  createFirmExpense,
  createFirmMove,
  createFirmSupplier,
  deleteFirmCategory,
  deleteFirmExpense,
  deleteFirmMove,
  deleteFirmSupplier,
  feeDebtorList,
  firmAccountCard,
  firmAccounts,
  firmExpenseCard,
  firmFormData,
  firmHistory,
  firmMain,
  firmMoveCard,
  firmNoAccount,
  firmReconcileInfo,
  firmSettingsState,
  firmSupplierRows,
  firmOpenings,
  payFirmExpense,
  saveFirmReconciliation,
  saveFirmSettings,
  supplierContractor,
  updateFirmCategory,
  updateFirmExpense,
  updateFirmSupplier,
  type Tx,
} from '@buhuchet/db';
import {
  FIRM_SETUP_STEPS,
  firmExpenseLeft,
  firmExpenseOverdue,
  firmExpenseStatus,
  hasPermission,
  monthOf,
  RecordNotFoundError,
  UI_TEXTS,
} from '@buhuchet/domain';
import {
  FirmAccountCard,
  FirmAccountParam,
  FirmAssigned,
  FirmAssignRequest,
  FirmCategoryEditRequest,
  FirmCategoryRequest,
  FirmDeleteRequest,
  FirmExpenseCard,
  FirmExpenseEditRequest,
  FirmExpensePaid,
  FirmExpensePayRequest,
  FirmExpenseRequest,
  FirmForm,
  FirmIdParam,
  FirmMain,
  FirmMainQuery,
  FirmMoveCard,
  FirmMoveRequest,
  FirmNoAccountList,
  FirmReconcileInfo,
  FirmReconcileQuery,
  FirmReconcileRequest,
  FirmReconcileSaved,
  FirmSaved,
  FirmSettingsRequest,
  FirmSettingsView,
  FirmSupplierCard,
  FirmSupplierEditRequest,
  FirmSupplierRequest,
  FirmVersionRequest,
} from '@buhuchet/shared';
import { eq } from 'drizzle-orm';
import { contractors, firmCategories } from '@buhuchet/db/schema';
import { z } from 'zod';
import type { ApiDeps } from '../../../deps';
import type { AppEnv } from '../../../env';
import { apiFail } from '../../../errors';
import { scopeSqlOf } from '../../contractors/common';
import {
  canEdit,
  canView,
  canWrite,
  cardResponses,
  editReadResponses,
  inFirm,
  json,
  readResponses,
  writeResponses,
  type FirmCtx,
} from './common';

/* Карточки и записи «Учёта»: «Главное», счёт и сверка, расходы, движения, поставщики, статьи, настройка. */

const tags = ['mgmt'];
const body = <S>(schema: S) => ({ required: true, content: json(schema) });
const Empty = z.object({});

/* ───────────── «Главное» и счёт ───────────── */

export const mainRoute = createRoute({
  method: 'get',
  path: '/mgmt/money/main',
  tags,
  summary: '«Главное»: деньги фирмы сейчас',
  middleware: [canView] as const,
  request: { query: FirmMainQuery },
  responses: {
    200: {
      description:
        'Остатки счетов, деньги клиентов на налоги, доходы и расходы по месяцам, последние операции',
      content: json(FirmMain),
    },
    400: { description: 'Неверное число месяцев', content: writeResponses[400].content },
    ...readResponses,
  },
});
export function mainHandler(deps: ApiDeps): RouteHandler<typeof mainRoute, AppEnv> {
  return async (c) => {
    const { months } = c.req.valid('query');
    const result = await inFirm(deps, c, async (tx, ctx) => {
      const { steps, accounts, ...main } = await firmMain(tx, { ...ctx, months });
      return {
        ...main,
        accounts: accounts.map(({ mainFee: _fee, ...a }) => a),
        canEdit: canWrite(ctx),
        setupLeft: ctx.subject.isOwner ? FIRM_SETUP_STEPS.length - steps.length : 0,
      };
    });
    c.header('Cache-Control', 'no-store');
    return c.json(result, 200);
  };
}

export const accountRoute = createRoute({
  method: 'get',
  path: '/mgmt/money/accounts/{key}',
  tags,
  summary: 'Окно счёта: остаток, месяцы, операции, сверка',
  middleware: [canView] as const,
  request: { params: FirmAccountParam },
  responses: {
    200: { description: 'Счёт фирмы', content: json(FirmAccountCard) },
    400: { description: 'Такого счёта нет', content: writeResponses[400].content },
    ...readResponses,
  },
});
export function accountHandler(deps: ApiDeps): RouteHandler<typeof accountRoute, AppEnv> {
  return async (c) => {
    const { key } = c.req.valid('param');
    const result = await inFirm(deps, c, async (tx, ctx) => {
      const { mainFee: _fee, ...card } = await firmAccountCard(tx, key, ctx);
      return { ...card, canEdit: canWrite(ctx) };
    });
    return c.json(result, 200);
  };
}

export const reconcileInfoRoute = createRoute({
  method: 'get',
  path: '/mgmt/money/accounts/{key}/reconciliation',
  tags,
  summary: '«Сверить»: сколько должно быть на счёте',
  middleware: [canEdit] as const,
  request: { params: FirmAccountParam, query: FirmReconcileQuery },
  responses: {
    200: {
      description: 'Деньги фирмы и клиентов на дату и операции с прошлой сверки',
      content: json(FirmReconcileInfo),
    },
    400: { description: 'Неверная дата или счёт', content: writeResponses[400].content },
    ...editReadResponses,
  },
});
export function reconcileInfoHandler(
  deps: ApiDeps,
): RouteHandler<typeof reconcileInfoRoute, AppEnv> {
  return async (c) => {
    const { key } = c.req.valid('param');
    const { date } = c.req.valid('query');
    return c.json(await inFirm(deps, c, (tx, ctx) => firmReconcileInfo(tx, key, date, ctx)), 200);
  };
}

export const reconcileRoute = createRoute({
  method: 'post',
  path: '/mgmt/money/accounts/{key}/reconciliation',
  tags,
  summary: '«Записать сверку»',
  middleware: [canEdit] as const,
  request: { params: FirmAccountParam, body: body(FirmReconcileRequest) },
  responses: {
    201: { description: 'Сверка записана, разница посчитана', content: json(FirmReconcileSaved) },
    ...writeResponses,
  },
});
export function reconcileHandler(deps: ApiDeps): RouteHandler<typeof reconcileRoute, AppEnv> {
  return async (c) => {
    const { key } = c.req.valid('param');
    const input = c.req.valid('json');
    return c.json(
      await inFirm(deps, c, (tx, ctx) => saveFirmReconciliation(tx, key, input, ctx)),
      201,
    );
  };
}

export const formRoute = createRoute({
  method: 'get',
  path: '/mgmt/money/form',
  tags,
  summary: 'Счета, статьи и поставщики для окон записи',
  middleware: [canEdit] as const,
  responses: {
    200: { description: 'Данные окон «Расход», «Перевод», «Оплачено»', content: json(FirmForm) },
    ...editReadResponses,
  },
});
export function formHandler(deps: ApiDeps): RouteHandler<typeof formRoute, AppEnv> {
  return async (c) =>
    c.json(
      await inFirm(deps, c, async (tx, ctx) => {
        const form = await firmFormData(tx, ctx);
        return { ...form, accounts: form.accounts.map(({ mainFee: _fee, ...a }) => a) };
      }),
      200,
    );
}

/* ───────────── Расходы ───────────── */

export const expenseCreateRoute = createRoute({
  method: 'post',
  path: '/mgmt/money/expenses',
  tags,
  summary: 'Записать расход или счёт поставщика',
  middleware: [canEdit] as const,
  request: { body: body(FirmExpenseRequest) },
  responses: {
    201: { description: 'Расход записан', content: json(FirmSaved) },
    ...writeResponses,
  },
});
export function expenseCreateHandler(
  deps: ApiDeps,
): RouteHandler<typeof expenseCreateRoute, AppEnv> {
  return async (c) => {
    const input = c.req.valid('json');
    return c.json(await inFirm(deps, c, (tx, ctx) => createFirmExpense(tx, input, ctx)), 201);
  };
}

export const expenseRoute = createRoute({
  method: 'get',
  path: '/mgmt/money/expenses/{id}',
  tags,
  summary: 'Карточка расхода',
  middleware: [canView] as const,
  request: { params: FirmIdParam },
  responses: {
    200: { description: 'Расход с оплатами', content: json(FirmExpenseCard) },
    ...cardResponses,
  },
});
export function expenseHandler(deps: ApiDeps): RouteHandler<typeof expenseRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    return c.json(
      await inFirm(deps, c, async (tx, ctx) => ({
        ...(await firmExpenseCard(tx, id, ctx)),
        canEdit: canWrite(ctx),
      })),
      200,
    );
  };
}

export const expenseEditRoute = createRoute({
  method: 'put',
  path: '/mgmt/money/expenses/{id}',
  tags,
  summary: 'Изменить расход',
  middleware: [canEdit] as const,
  request: { params: FirmIdParam, body: body(FirmExpenseEditRequest) },
  responses: {
    200: { description: 'Расход изменён', content: json(FirmSaved) },
    ...writeResponses,
  },
});
export function expenseEditHandler(deps: ApiDeps): RouteHandler<typeof expenseEditRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const input = c.req.valid('json');
    return c.json(await inFirm(deps, c, (tx, ctx) => updateFirmExpense(tx, id, input, ctx)), 200);
  };
}

export const expensePayRoute = createRoute({
  method: 'post',
  path: '/mgmt/money/expenses/{id}/payments',
  tags,
  summary: '«Оплачено»: оплатить счёт целиком, частью или авансом',
  middleware: [canEdit] as const,
  request: { params: FirmIdParam, body: body(FirmExpensePayRequest) },
  responses: {
    201: { description: 'Оплата записана: остаток и излишек', content: json(FirmExpensePaid) },
    ...writeResponses,
  },
});
export function expensePayHandler(deps: ApiDeps): RouteHandler<typeof expensePayRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const input = c.req.valid('json');
    return c.json(await inFirm(deps, c, (tx, ctx) => payFirmExpense(tx, id, input, ctx)), 201);
  };
}

export const expenseDeleteRoute = createRoute({
  method: 'post',
  path: '/mgmt/money/expenses/{id}/delete',
  tags,
  summary: 'Удалить расход с причиной',
  middleware: [canEdit] as const,
  request: { params: FirmIdParam, body: body(FirmDeleteRequest) },
  responses: {
    200: { description: 'Удалён: остаётся в истории', content: json(Empty) },
    ...writeResponses,
  },
});
export function expenseDeleteHandler(
  deps: ApiDeps,
): RouteHandler<typeof expenseDeleteRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const input = c.req.valid('json');
    await inFirm(deps, c, (tx, ctx) => deleteFirmExpense(tx, id, input, ctx));
    return c.json({}, 200);
  };
}

/* ───────────── Переводы, вложения, займы, прочий доход ───────────── */

export const moveCreateRoute = createRoute({
  method: 'post',
  path: '/mgmt/money/moves',
  tags,
  summary: 'Записать перевод, вложение, займ или прочий доход',
  middleware: [canEdit] as const,
  request: { body: body(FirmMoveRequest) },
  responses: {
    201: { description: 'Движение записано', content: json(FirmSaved) },
    ...writeResponses,
  },
});
export function moveCreateHandler(deps: ApiDeps): RouteHandler<typeof moveCreateRoute, AppEnv> {
  return async (c) => {
    const input = c.req.valid('json');
    return c.json(await inFirm(deps, c, (tx, ctx) => createFirmMove(tx, input, ctx)), 201);
  };
}

export const moveRoute = createRoute({
  method: 'get',
  path: '/mgmt/money/moves/{id}',
  tags,
  summary: 'Карточка движения',
  middleware: [canView] as const,
  request: { params: FirmIdParam },
  responses: {
    200: { description: 'Движение денег', content: json(FirmMoveCard) },
    ...cardResponses,
  },
});
export function moveHandler(deps: ApiDeps): RouteHandler<typeof moveRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    return c.json(
      await inFirm(deps, c, async (tx, ctx) => ({
        ...(await firmMoveCard(tx, id, ctx.t)),
        canEdit: canWrite(ctx),
      })),
      200,
    );
  };
}

export const moveDeleteRoute = createRoute({
  method: 'post',
  path: '/mgmt/money/moves/{id}/delete',
  tags,
  summary: 'Удалить движение с причиной',
  middleware: [canEdit] as const,
  request: { params: FirmIdParam, body: body(FirmDeleteRequest) },
  responses: {
    200: { description: 'Удалено: остаётся в истории', content: json(Empty) },
    ...writeResponses,
  },
});
export function moveDeleteHandler(deps: ApiDeps): RouteHandler<typeof moveDeleteRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const input = c.req.valid('json');
    await inFirm(deps, c, (tx, ctx) => deleteFirmMove(tx, id, input, ctx));
    return c.json({}, 200);
  };
}

/* ───────────── «Без счёта» ───────────── */

export const noAccountRoute = createRoute({
  method: 'get',
  path: '/mgmt/money/no-account',
  tags,
  summary: 'Оплаты услуг и проектов, у которых не указан счёт',
  middleware: [canEdit] as const,
  responses: {
    200: { description: 'Оплаты с начала учёта', content: json(FirmNoAccountList) },
    ...editReadResponses,
  },
});
export function noAccountHandler(deps: ApiDeps): RouteHandler<typeof noAccountRoute, AppEnv> {
  return async (c) =>
    c.json({ items: await inFirm(deps, c, (tx, ctx) => firmNoAccount(tx, ctx)) }, 200);
}

export const assignRoute = createRoute({
  method: 'post',
  path: '/mgmt/money/no-account',
  tags,
  summary: '«Куда поступили деньги»: указать счёт у выбранных оплат',
  middleware: [canEdit] as const,
  request: { body: body(FirmAssignRequest) },
  responses: {
    200: { description: 'У скольких оплат счёт изменён', content: json(FirmAssigned) },
    ...writeResponses,
  },
});
export function assignHandler(deps: ApiDeps): RouteHandler<typeof assignRoute, AppEnv> {
  return async (c) => {
    const input = c.req.valid('json');
    return c.json(
      { count: await inFirm(deps, c, (tx, ctx) => assignFirmAccount(tx, input, ctx)) },
      200,
    );
  };
}

/* ───────────── Поставщики ───────────── */

export const supplierCreateRoute = createRoute({
  method: 'post',
  path: '/mgmt/money/suppliers',
  tags,
  summary: 'Добавить поставщика',
  middleware: [canEdit] as const,
  request: { body: body(FirmSupplierRequest) },
  responses: {
    201: { description: 'Поставщик добавлен', content: json(FirmSaved) },
    ...writeResponses,
  },
});
export function supplierCreateHandler(
  deps: ApiDeps,
): RouteHandler<typeof supplierCreateRoute, AppEnv> {
  return async (c) => {
    const input = c.req.valid('json');
    return c.json(await inFirm(deps, c, (tx) => createFirmSupplier(tx, input)), 201);
  };
}

/** Поставщик — ещё и контрагент: только тому, кому этот контрагент виден; долг — с правом на плату. */
async function clientOf(tx: Tx, inn: string, ctx: FirmCtx) {
  const found = hasPermission(ctx.subject, 'cpView') ? await supplierContractor(tx, inn) : null;
  if (!found) return null;
  const scope = scopeSqlOf(ctx.subject);
  if (scope) {
    const [seen] = await tx
      .select({ id: contractors.id })
      .from(contractors)
      .where(scope)
      .then((rows) => rows.filter((r) => r.id === found.id));
    if (!seen) return null;
  }
  const fee = ctx.features.fee && hasPermission(ctx.subject, 'fee');
  const debt = fee
    ? ((await feeDebtorList(tx, { scope: eq(contractors.id, found.id), today: ctx.today }))[0]?.fees
        .debt ?? 0)
    : null;
  return { ...found, debt };
}

export const supplierRoute = createRoute({
  method: 'get',
  path: '/mgmt/money/suppliers/{id}',
  tags,
  summary: 'Карточка поставщика',
  middleware: [canView] as const,
  request: { params: FirmIdParam },
  responses: {
    200: { description: 'Долг, аванс, счета и расходы', content: json(FirmSupplierCard) },
    ...cardResponses,
  },
});
export function supplierHandler(deps: ApiDeps): RouteHandler<typeof supplierRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const result = await inFirm(deps, c, async (tx, ctx) => {
      const [s] = await firmSupplierRows(tx, ctx.today, id);
      if (!s) throw new RecordNotFoundError('firm_supplier', id);
      const names = new Map(
        (
          await tx.select({ id: firmCategories.id, name: firmCategories.name }).from(firmCategories)
        ).map((x) => [x.id, x.name]),
      );
      return {
        id: s.id,
        version: s.version,
        name: s.name,
        inn: s.inn,
        phone: s.phone,
        requisites: s.requisites,
        note: s.note,
        debt: s.debt,
        advance: s.advance,
        overdue: s.overdue,
        used: s.used,
        audit: s.audit,
        history: await firmHistory(tx, 'firm_supplier', s.id),
        client: await clientOf(tx, s.inn, ctx),
        expenses: s.expenses.map((e) => ({
          id: e.id,
          month: e.month,
          category: names.get(e.categoryId) ?? '',
          status: firmExpenseStatus(e),
          overdue: firmExpenseOverdue(e, ctx.today),
          dueOn: e.dueOn,
          amount: e.amount,
          left: firmExpenseLeft(e),
        })),
        canEdit: canWrite(ctx),
      };
    });
    return c.json(result, 200);
  };
}

export const supplierEditRoute = createRoute({
  method: 'put',
  path: '/mgmt/money/suppliers/{id}',
  tags,
  summary: 'Изменить поставщика',
  middleware: [canEdit] as const,
  request: { params: FirmIdParam, body: body(FirmSupplierEditRequest) },
  responses: {
    200: { description: 'Поставщик изменён', content: json(FirmSaved) },
    ...writeResponses,
  },
});
export function supplierEditHandler(deps: ApiDeps): RouteHandler<typeof supplierEditRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const input = c.req.valid('json');
    return c.json(await inFirm(deps, c, (tx) => updateFirmSupplier(tx, id, input)), 200);
  };
}

export const supplierDeleteRoute = createRoute({
  method: 'post',
  path: '/mgmt/money/suppliers/{id}/delete',
  tags,
  summary: 'Удалить поставщика без счетов и платежей',
  middleware: [canEdit] as const,
  request: { params: FirmIdParam, body: body(FirmVersionRequest) },
  responses: {
    200: { description: 'Поставщик удалён', content: json(Empty) },
    ...writeResponses,
  },
});
export function supplierDeleteHandler(
  deps: ApiDeps,
): RouteHandler<typeof supplierDeleteRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version } = c.req.valid('json');
    await inFirm(deps, c, (tx) => deleteFirmSupplier(tx, id, version));
    return c.json({}, 200);
  };
}

/* ───────────── Статьи расходов ───────────── */

export const categoryCreateRoute = createRoute({
  method: 'post',
  path: '/mgmt/money/categories',
  tags,
  summary: 'Добавить статью расходов',
  middleware: [canEdit] as const,
  request: { body: body(FirmCategoryRequest) },
  responses: {
    201: { description: 'Статья добавлена', content: json(FirmSaved) },
    ...writeResponses,
  },
});
export function categoryCreateHandler(
  deps: ApiDeps,
): RouteHandler<typeof categoryCreateRoute, AppEnv> {
  return async (c) => {
    const { name } = c.req.valid('json');
    return c.json(await inFirm(deps, c, (tx) => createFirmCategory(tx, name)), 201);
  };
}

export const categoryEditRoute = createRoute({
  method: 'put',
  path: '/mgmt/money/categories/{id}',
  tags,
  summary: 'Переименовать, скрыть или показать статью',
  middleware: [canEdit] as const,
  request: { params: FirmIdParam, body: body(FirmCategoryEditRequest) },
  responses: {
    200: { description: 'Статья изменена', content: json(FirmSaved) },
    ...writeResponses,
  },
});
export function categoryEditHandler(deps: ApiDeps): RouteHandler<typeof categoryEditRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const input = c.req.valid('json');
    return c.json(await inFirm(deps, c, (tx) => updateFirmCategory(tx, id, input)), 200);
  };
}

export const categoryDeleteRoute = createRoute({
  method: 'post',
  path: '/mgmt/money/categories/{id}/delete',
  tags,
  summary: 'Удалить статью без записей',
  middleware: [canEdit] as const,
  request: { params: FirmIdParam, body: body(FirmVersionRequest) },
  responses: {
    200: { description: 'Статья удалена', content: json(Empty) },
    ...writeResponses,
  },
});
export function categoryDeleteHandler(
  deps: ApiDeps,
): RouteHandler<typeof categoryDeleteRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version } = c.req.valid('json');
    await inFirm(deps, c, (tx, ctx) => deleteFirmCategory(tx, id, version, ctx));
    return c.json({}, 200);
  };
}

/* ───────────── Настройка учёта ───────────── */

/** Настройку видит и меняет только владелец: в ней — методы зарплаты и имена, у кого они назначены. */
const ownerOnly = (ctx: FirmCtx) => {
  if (!ctx.subject.isOwner) apiFail(403, 'firm_owner_only', UI_TEXTS['err.firm_owner_only'].ru);
};

async function settingsView(tx: Tx, ctx: FirmCtx) {
  const s = await firmSettingsState(tx, ctx.today);
  const openings = await firmOpenings(tx);
  const accounts = await firmAccounts(tx, ctx.t);
  const today = monthOf(ctx.today);
  return {
    version: s.version,
    month: monthOf(s.startsOn),
    today: ctx.today,
    tariff: s.tariff,
    tariffs: s.tariffs,
    reportTypes: s.reportTypes,
    payDay: s.payDay,
    methods: s.methods,
    methodUse: s.methodUse,
    accounts: accounts.map(({ mainFee: _fee, ...a }) => ({
      ...a,
      opening: openings.get(a.key) ?? 0,
    })),
    steps: s.steps,
    hasClosed: s.hasClosed,
    booksClosed: s.booksClosed,
    maxMonth: s.firstApproved && s.firstApproved < today ? s.firstApproved : today,
    isOwner: true,
  };
}

export const settingsRoute = createRoute({
  method: 'get',
  path: '/mgmt/money/settings',
  tags,
  summary: 'Настройка учёта: начало, остатки, методы начисления',
  middleware: [canView] as const,
  responses: {
    200: { description: 'Настройка — только владельцу', content: json(FirmSettingsView) },
    ...readResponses,
  },
});
export function settingsHandler(deps: ApiDeps): RouteHandler<typeof settingsRoute, AppEnv> {
  return async (c) =>
    c.json(
      await inFirm(deps, c, (tx, ctx) => {
        ownerOnly(ctx);
        return settingsView(tx, ctx);
      }),
      200,
    );
}

export const settingsSaveRoute = createRoute({
  method: 'put',
  path: '/mgmt/money/settings',
  tags,
  summary: 'Сохранить настройку учёта или её шаг',
  middleware: [canEdit] as const,
  request: { body: body(FirmSettingsRequest) },
  responses: {
    200: { description: 'Настройка после сохранения', content: json(FirmSettingsView) },
    ...writeResponses,
  },
});
export function settingsSaveHandler(deps: ApiDeps): RouteHandler<typeof settingsSaveRoute, AppEnv> {
  return async (c) => {
    const input = c.req.valid('json');
    return c.json(
      await inFirm(deps, c, async (tx, ctx) => {
        ownerOnly(ctx);
        await saveFirmSettings(tx, input, {
          today: ctx.today,
          t: ctx.t,
          accounts: await firmAccounts(tx, ctx.t),
        });
        return settingsView(tx, ctx);
      }),
      200,
    );
  };
}
