import {
  FirmRefusedError,
  MgmtPlanRefusedError,
  orgMenuSettings,
  withOrgContext,
  type Tx,
} from '@buhuchet/db';
import {
  formatText,
  hasPermission,
  MGMT_PLAN_MESSAGES,
  UI_TEXTS,
  type IsoDate,
  type Translate,
} from '@buhuchet/domain';
import { ApiError } from '@buhuchet/shared';
import type { SQL } from 'drizzle-orm';
import type { Context } from 'hono';
import type { ApiDeps } from '../../../deps';
import type { AppEnv } from '../../../env';
import { apiFail } from '../../../errors';
import { orgContextOf } from '../../../middleware/access';
import { scopeSqlOf, subjectOf, todayOf } from '../../contractors/common';
import { serverTexts } from '../../l10n/texts';

/*
 * «Учёт»: общее методов календаря, долгов и отчётов (поток 4): функция «Управленческий учёт», права и отказы
 * правил ответом API. Имена и суммы сотрудников сервер отдаёт только с «Видеть зарплату всех».
 */

export const error = { 'application/json': { schema: ApiError } };
export const json = <S>(schema: S) => ({ 'application/json': { schema } });
export const body = <S>(schema: S) => ({ required: true, content: json(schema) });

/** Ответы каждого метода: нет входа, нет права или функция выключена. */
export const denied = {
  401: { description: 'Нет входа', content: error },
  403: {
    description: '«Управленческий учёт» выключен или нет права',
    content: error,
  },
} as const;
export const savedResponses = {
  400: { description: 'Данные не в формате или против правил', content: error },
  404: { description: 'Нет такой записи', content: error },
  409: { description: 'Запись изменена, месяц закрыт или платёж уже отмечен', content: error },
  ...denied,
} as const;

/** Кто смотрит и когда: день по Бишкеку, тексты словаря, видны ли имена сотрудников. */
export interface MgmtView {
  today: IsoDate;
  t: Translate;
  /** Тот же словарь для Excel. */
  raw: (key: string) => string;
  payView: boolean;
  canEdit: boolean;
  /** Чьи карточки контрагентов видит: право «Видеть контрагентов» и область «Свои» или «Все». */
  clients: SQL | null | undefined;
}

async function withMgmtErrors<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof MgmtPlanRefusedError)
      apiFail(
        e.status,
        `mgmt_plan_${e.reason}`,
        MGMT_PLAN_MESSAGES[e.reason],
        e.field ? { field: e.field } : undefined,
      );
    if (e instanceof FirmRefusedError)
      apiFail(e.status, e.code, formatText(UI_TEXTS[`err.${e.code}`].ru, e.params), {
        ...(e.field ? { field: e.field } : {}),
        ...e.params,
      });
    throw e;
  }
}

/** Транзакция «Учёта»: функция выключена — 403 `mgmt_off`, отказы правил — ответом API. */
export async function inMgmt<T>(
  deps: ApiDeps,
  c: Context<AppEnv>,
  fn: (tx: Tx, view: MgmtView) => Promise<T>,
  kind?: 'export',
): Promise<T> {
  const ctx = orgContextOf(c);
  const subject = subjectOf(c);
  // Словарь — до транзакции: у него своё соединение.
  const raw = await serverTexts(deps);
  const view: MgmtView = {
    today: todayOf(deps),
    t: (key, params) => formatText(raw(key), params),
    raw,
    payView: hasPermission(subject, 'payView'),
    canEdit: hasPermission(subject, 'maEdit'),
    clients: hasPermission(subject, 'cpView') ? scopeSqlOf(subject) : null,
  };
  c.header('Cache-Control', 'no-store');
  return withOrgContext(deps.db, kind ? { ...ctx, kind } : ctx, async (tx) => {
    const { features } = await orgMenuSettings(tx, ctx.orgId);
    if (!features.mgmt) apiFail(403, 'mgmt_off', UI_TEXTS['err.mgmt_off'].ru);
    return withMgmtErrors(() => fn(tx, view));
  });
}
