import { createRoute } from '@hono/zod-openapi';
import {
  loadPayBook,
  orgMenuSettings,
  PayrollError,
  withOrgContext,
  type PayBook,
  type PayTexts,
  type Tx,
} from '@buhuchet/db';
import {
  defaultUiTexts,
  formatText,
  UI_TEXTS,
  type AccessSubject,
  type IsoDate,
  type UiTextKey,
} from '@buhuchet/domain';
import type { Context } from 'hono';
import type { z, ZodObject, ZodType } from 'zod';
import type { ApiDeps } from '../../../deps';
import type { AppEnv } from '../../../env';
import { apiFail } from '../../../errors';
import { exportRateResponses, xlsxContent } from '../../../lists/export';
import { orgContextOf, requireEmployee, requirePermission } from '../../../middleware/access';
import { error, subjectOf, todayOf } from '../../contractors/common';
import { serverTexts } from '../../l10n/texts';

/*
 * «Учёт» → «Зарплата» (ТЗ «Доработки 01.01.2027», П5–П11, К3–К7). Читает тот, у кого «Видеть зарплату всех»
 * (payView); записывает — с обоими правами: ещё «Рассчитывать зарплату» (payRun); сотрудник без прав видит только свой утверждённый
 * листок (`slips.ts`). Права проверяют и метод, и политики базы (`app.pay_access()`).
 */

export interface PayReq {
  today: IsoDate;
  /** Тексты словаря с подстановками, прочитанные до транзакции (п. О-46). */
  t: PayTexts;
  subject: AccessSubject;
  book: () => Promise<PayBook>;
  deps: ApiDeps;
  orgId: string;
}

const DEFAULTS = defaultUiTexts();
export const refusalText = (code: string, params: Readonly<Record<string, string>> = {}): string =>
  formatText(DEFAULTS[`err.${code}` as UiTextKey] ?? code, params);

/** Транзакция зарплаты: «Управленческий учёт» выключен — 403 `mgmt_off`; отказы правил — ответом API. */
export async function inPayroll<T>(
  deps: ApiDeps,
  c: Context<AppEnv>,
  fn: (tx: Tx, req: PayReq) => Promise<T>,
  kind?: 'export',
): Promise<T> {
  const org = orgContextOf(c);
  const texts = await serverTexts(deps);
  const today = todayOf(deps);
  return withOrgContext(deps.db, kind ? { ...org, kind } : org, async (tx) => {
    const { features } = await orgMenuSettings(tx, org.orgId);
    if (!features.mgmt) apiFail(403, 'mgmt_off', UI_TEXTS['err.mgmt_off'].ru);
    let book: Promise<PayBook> | undefined;
    try {
      return await fn(tx, {
        today,
        t: (key, params) => formatText(texts(key), params),
        subject: subjectOf(c),
        book: () => (book ??= loadPayBook(tx, today)),
        deps,
        orgId: org.orgId,
      });
    } catch (e) {
      if (e instanceof PayrollError)
        apiFail(e.status, e.code, refusalText(e.code, e.params), {
          ...(e.field ? { field: e.field } : {}),
          ...e.params,
        });
      throw e;
    }
  });
}

/* ── Описание метода ── */

const json = <S>(schema: S) => ({ 'application/json': { schema } });
const unauthorized = { description: 'Нет входа', content: error };
const refusals = (right: string) => ({
  400: { description: 'Неверные данные: поле — в details.field', content: error },
  401: unauthorized,
  403: {
    description: `Нет права «${right}» или функция «Управленческий учёт» выключена`,
    content: error,
  },
  404: { description: 'Записи нет', content: error },
  409: {
    description:
      'Запись изменена другим пользователем, месяц закрыт, документ утверждён или повтор с другими данными',
    content: error,
  },
});

/** Кому открыт метод: чтение всех, расчёт, сам сотрудник. */
const RIGHTS = {
  view: { gates: [requirePermission('payView')], title: 'Видеть зарплату всех' },
  // Расчёт показывает суммы людей: одного payRun мало, базе тоже нужен payView (`app.pay_access()`).
  run: {
    gates: [requirePermission('payView'), requirePermission('payRun')],
    title: 'Рассчитывать зарплату» и «Видеть зарплату всех',
  },
  // Кто может выдать право «Видеть деньги и отчёты фирмы»: больше своих прав не выдают (`roleChangeProblem`).
  grant: {
    gates: [requirePermission('staff'), requirePermission('maView')],
    title: 'Сотрудники и роли» и «Видеть деньги и отчёты фирмы',
  },
  own: { gates: [requireEmployee], title: 'сотрудник организации' },
} as const;

type Parsed<S> = S extends ZodType ? z.output<S> : undefined;

interface MethodInfo<P, Q, B, O extends ZodType> {
  method: 'get' | 'post' | 'put';
  path: string;
  summary: string;
  right: keyof typeof RIGHTS;
  params?: P;
  query?: Q;
  body?: B;
  out: O;
  /** 201 у созданной записи. */
  created?: true;
  run: (
    tx: Tx,
    req: PayReq,
    input: { params: Parsed<P>; query: Parsed<Q>; body: Parsed<B> },
  ) => Promise<z.input<O>>;
}

/** Метод вкладки «Зарплата»: маршрут OpenAPI и обработчик в транзакции зарплаты. */
export interface PayMethod {
  route: ReturnType<typeof createRoute>;
  handler: (deps: ApiDeps) => (c: Context<AppEnv>) => Promise<Response>;
}

const valid = (c: Context<AppEnv>, part: 'param' | 'query' | 'json', on: unknown): never =>
  (on ? (c.req as unknown as { valid: (p: string) => unknown }).valid(part) : undefined) as never;

const requestOf = (info: { params?: unknown; query?: unknown; body?: unknown }) => ({
  ...(info.params ? { params: info.params as ZodObject } : {}),
  ...(info.query ? { query: info.query as ZodObject } : {}),
  ...(info.body ? { body: { required: true, content: json(info.body as ZodType) } } : {}),
});

export function payMethod<
  O extends ZodType,
  P extends ZodObject | undefined = undefined,
  Q extends ZodObject | undefined = undefined,
  B extends ZodType | undefined = undefined,
>(info: MethodInfo<P, Q, B, O>): PayMethod {
  const { gates, title } = RIGHTS[info.right];
  const status = info.created ? 201 : 200;
  return {
    route: createRoute({
      method: info.method,
      path: `/mgmt/pay${info.path}`,
      tags: ['mgmt'],
      summary: info.summary,
      middleware: [...gates],
      request: requestOf(info),
      responses: {
        [status]: { description: info.summary, content: json(info.out) },
        ...refusals(title),
      },
    }) as unknown as PayMethod['route'],
    handler: (deps) => async (c) => {
      const body = await inPayroll(deps, c, (tx, req) =>
        info.run(tx, req, {
          params: valid(c, 'param', info.params),
          query: valid(c, 'query', info.query),
          body: valid(c, 'json', info.body),
        }),
      );
      // Суммы зарплаты не остаются в кеше браузера и посредников.
      c.header('Cache-Control', 'no-store');
      // Ответ — только то, что описано в схеме: лишнее поле слоя данных наружу не уходит.
      return c.json(info.out.parse(body) as object, status);
    },
  };
}

/** Выгрузка в Excel: право «Выгружать в Excel» сверх «Видеть зарплату всех». */
export function payExport<
  P extends ZodObject | undefined = undefined,
  Q extends ZodObject | undefined = undefined,
>(info: {
  path: string;
  summary: string;
  params?: P;
  query?: Q;
  run: (
    deps: ApiDeps,
    c: Context<AppEnv>,
    input: { params: Parsed<P>; query: Parsed<Q> },
  ) => Promise<Response>;
}): PayMethod {
  return {
    route: createRoute({
      method: 'get',
      path: `/mgmt/pay${info.path}`,
      tags: ['mgmt'],
      summary: info.summary,
      middleware: [...RIGHTS.view.gates, requirePermission('export')],
      request: requestOf(info),
      responses: {
        200: { description: info.summary, content: xlsxContent },
        ...refusals('Видеть зарплату всех» и «Выгружать в Excel'),
        ...exportRateResponses,
      },
    }) as unknown as PayMethod['route'],
    handler: (deps) => (c) =>
      info.run(deps, c, {
        params: valid(c, 'param', info.params),
        query: valid(c, 'query', info.query),
      }),
  };
}
