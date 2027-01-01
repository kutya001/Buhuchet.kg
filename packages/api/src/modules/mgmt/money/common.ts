import {
  FirmRefusedError,
  orgMenuSettings,
  withOrgContext,
  type ListPageResult,
  type Tx,
} from '@buhuchet/db';
import {
  defaultUiTexts,
  formatText,
  hasPermission,
  UI_TEXTS,
  type AccessSubject,
  type IsoDate,
  type UiTextKey,
} from '@buhuchet/domain';
import { ListExportParams, ListQueryParams, ListValues, ListValuesQuery } from '@buhuchet/shared';
import type { SQL } from 'drizzle-orm';
import type { Context } from 'hono';
import type { ApiDeps } from '../../../deps';
import type { AppEnv } from '../../../env';
import { apiFail, listQueryResponses } from '../../../errors';
import { exportRateResponses, xlsxContent } from '../../../lists/export';
import { orgContextOf, requirePermission } from '../../../middleware/access';
import { error, scopeSqlOf, subjectOf, todayOf } from '../../contractors/common';
import { serverTexts } from '../../l10n/texts';

/*
 * «Учёт» → деньги фирмы (ТЗ «Доработки 01.01.2027», П1–П4, И1, И2, К1, К2). Видит тот, у кого «Учёт фирмы:
 * видеть»; записывает — «Учёт фирмы: вести»; настройку меняет только владелец. Имена в выплатах и
 * бонусах — только с «Видеть зарплату всех»: решает сервер, а не экран.
 */

export const canView = requirePermission('maView');
export const canEdit = requirePermission('maEdit');

export const json = <S>(schema: S) => ({ 'application/json': { schema } });
const noAuth = { description: 'Нет входа', content: error };
const noView = {
  description: 'Нет права «Учёт фирмы: видеть» или функция «Управленческий учёт» выключена',
  content: error,
};
const noEdit = {
  description: 'Нет права «Учёт фирмы: вести» или функция «Управленческий учёт» выключена',
  content: error,
};

/** Ответы методов чтения. */
export const readResponses = { 401: noAuth, 403: noView } as const;
export const editReadResponses = { 401: noAuth, 403: noEdit } as const;
export const cardResponses = {
  ...readResponses,
  404: { description: 'Записи нет', content: error },
} as const;
/** Ответы записи: неверные данные, нет права, нет записи, «не сейчас». */
export const writeResponses = {
  400: { description: 'Неверные данные: поле — в details.field', content: error },
  401: noAuth,
  403: noEdit,
  404: { description: 'Записи нет', content: error },
  409: {
    description:
      'Запись изменена другим пользователем, месяц закрыт, повтор или запись больше нельзя менять',
    content: error,
  },
} as const;
export const listResponses = { ...listQueryResponses, ...readResponses } as const;
export const valuesResponses = {
  200: { description: 'Значения столбца с числом строк', content: json(ListValues) },
  ...listResponses,
} as const;
export const exportResponses = {
  200: { description: 'Файл Excel: строки под поиском и фильтрами', content: xlsxContent },
  ...listResponses,
  ...exportRateResponses,
} as const;
export { ListExportParams, ListQueryParams, ListValuesQuery };

export interface FirmCtx {
  today: IsoDate;
  t: (key: string) => string;
  payView: boolean;
  /** Чьи ИНН, телефоны и договоры видны в столбцах «Операций»: право и область контрагентов. */
  clients: SQL | null | undefined;
  subject: AccessSubject;
  features: Awaited<ReturnType<typeof orgMenuSettings>>['features'];
  orgId: string;
}

const DEFAULTS = defaultUiTexts();
/** Отказ слоя данных ответом API: текст — из словаря, поле — в `details`. */
export const refuseFirm = (e: FirmRefusedError): never =>
  apiFail(
    e.status,
    e.code,
    formatText(DEFAULTS[`err.${e.code}` as UiTextKey] ?? e.code, e.params),
    {
      ...(e.field ? { field: e.field } : {}),
      ...e.params,
    },
  );

/**
 * Транзакция «Учёта»: функция выключена в «Учётной политике» — 403 `mgmt_off`; отказы слоя данных — ответом
 * API. Тексты словаря читаются до транзакции (п. О-46).
 */
export async function inFirm<T>(
  deps: ApiDeps,
  c: Context<AppEnv>,
  fn: (tx: Tx, ctx: FirmCtx) => Promise<T>,
  kind?: 'export',
): Promise<T> {
  const org = orgContextOf(c);
  const subject = subjectOf(c);
  const t = await serverTexts(deps);
  return withOrgContext(deps.db, kind ? { ...org, kind } : org, async (tx) => {
    const { features } = await orgMenuSettings(tx, org.orgId);
    if (!features.mgmt) apiFail(403, 'mgmt_off', UI_TEXTS['err.mgmt_off'].ru);
    try {
      return await fn(tx, {
        today: todayOf(deps),
        t,
        payView: hasPermission(subject, 'payView'),
        clients: hasPermission(subject, 'cpView') ? scopeSqlOf(subject) : null,
        subject,
        features,
        orgId: org.orgId,
      });
    } catch (e) {
      if (e instanceof FirmRefusedError) refuseFirm(e);
      throw e;
    }
  });
}

/** Страница общего списка ответом API. */
export const pageOut = <T, R>(page: ListPageResult<T>, item: (row: T) => R) => ({
  items: page.rows.map(item),
  total: page.total,
  page: page.page,
  size: page.size,
  totals: page.totals,
  ...(page.groups ? { groups: page.groups, rowGroups: page.rowGroups } : {}),
});

export const canWrite = (ctx: FirmCtx): boolean => hasPermission(ctx.subject, 'maEdit');
