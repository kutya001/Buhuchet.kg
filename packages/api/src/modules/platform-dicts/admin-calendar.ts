import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  adminCalendarCopy,
  adminCalendarCopyPlan,
  adminCalendarHistory,
  adminCalendarLoadFile,
  adminCalendarPut,
  enqueueDuesRecalc,
  withUserContext,
  type Tx,
} from '@buhuchet/db';
import {
  bishkekDate,
  calendarAdminYears,
  DICT_HISTORY_SHOWN,
  parseCalendarFile,
  RecordNotFoundError,
  type CalendarFile,
  type CalendarFileError,
  type CalendarPutProblem,
} from '@buhuchet/domain';
import {
  AdminCalendarChanged,
  AdminCalendarCopied,
  AdminCalendarCopyPlan,
  AdminCalendarDayForm,
  AdminCalendarFileForm,
  AdminDictHistory,
  ApiError,
} from '@buhuchet/shared';
import type { Context } from 'hono';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { requirePlatformAdmin } from '../../middleware/access';
import { recalcQueued } from './admin-dues';

/*
 * Админка → «Справочники платформы» → «Производственный календарь» (ТЗ «Производственный календарь КР»;
 * доработки 23.12.2026, П2; прототип v215 admin/prod-cal-admin.js, calCopyDlg): «Изменить день»,
 * «Загрузить файл года», «Календарь на следующий год копированием» и «История изменений». Только
 * администратору платформы; просмотр — общий для всех (`production-calendar.ts`). Адреса без кода
 * справочника — раньше общих `/admin/platform-dicts/{dict}`.
 */

const error = { 'application/json': { schema: ApiError } };
const denied = {
  401: { description: 'Нет входа', content: error },
  403: { description: 'Не администратор платформы', content: error },
} as const;
const json = <T>(schema: T) => ({ 'application/json': { schema } });

const P = '/admin/platform-dicts/calendar';

const adminTx = <T>(
  deps: ApiDeps,
  c: Context<AppEnv>,
  fn: Parameters<typeof withUserContext<T>>[2],
) => withUserContext(deps.db, c.get('session')!.userId, fn);

/** «Сегодня» по Бишкеку: годы вкладки — текущий и следующий. */
const todayOf = (deps: ApiDeps) => bishkekDate(deps.clock.now());

/** Правка календаря пересчитывает сроки всех несданных отчётов (прототип recalcDues). */
const CALENDAR = { kind: 'calendar' } as const;

/** Правка календаря и пересчёт сроков в очереди — одной транзакцией. */
const withRecalc = async <T extends { ok: boolean }>(tx: Tx, result: T, recalc = true) =>
  ({
    ...result,
    queued: result.ok && recalc ? await enqueueDuesRecalc(tx, CALENDAR) : undefined,
  }) as T & { queued?: string };

/** Отказ «Изменить день календаря» — 400 под полем окна (прототип pcalEditDlg). */
const PROBLEM: Readonly<Record<CalendarPutProblem, { field: string; text: string }>> = {
  date_year: { field: 'date', text: 'Дата — только текущего или следующего года' },
  not_saturday: { field: 'kind', text: '«Рабочая суббота» — только у субботы' },
  name_required: { field: 'name', text: 'Введите название' },
};

export const putAdminCalendarDayRoute = createRoute({
  method: 'post',
  path: `${P}/day`,
  tags: ['platform-dicts'],
  summary: '«Изменить день календаря»: вид дня и название на одну дату',
  middleware: [requirePlatformAdmin] as const,
  request: { body: { required: true, content: json(AdminCalendarDayForm) } },
  responses: {
    200: {
      description: 'День сохранён; у скольких несданных отчётов пересчитан срок',
      content: json(AdminCalendarChanged),
    },
    400: {
      description:
        'Нет названия, дата не в текущем или следующем году, рабочая суббота не в субботу',
      content: error,
    },
    ...denied,
  },
});

export function putAdminCalendarDayHandler(
  deps: ApiDeps,
): RouteHandler<typeof putAdminCalendarDayRoute, AppEnv> {
  return async (c) => {
    const today = todayOf(deps);
    const result = await adminTx(deps, c, async (tx) => {
      const put = await adminCalendarPut(tx, c.req.valid('json'), today);
      return withRecalc(tx, put, put.ok && put.changed);
    });
    if (!result.ok) {
      const { field, text } = PROBLEM[result.problem];
      const [y, next] = calendarAdminYears(today);
      return apiFail(400, `calendar_${result.problem}`, text, { field, y, next });
    }
    // Сроки несданных отчётов — после сохранения дня, каждая организация своей транзакцией.
    const { reports, pending } = await recalcQueued(deps, result.queued);
    return c.json({ recalculated: reports, pending }, 200);
  };
}

/** Почему приказ не прочитан (прототип pcalParse): те же слова, что в окне «Загрузить файл года». */
const FILE_ERROR: Readonly<Record<CalendarFileError['code'], string>> = {
  scan: 'В файле нет текста: похоже, это скан',
  not_calendar: 'Это не похоже на производственный календарь',
  no_holidays: 'Не удалось прочитать список нерабочих праздничных дней',
};

/** Приказ разбирает сервер: браузер присылает текст, а не готовые дни. */
function fileOf(text: string): CalendarFile {
  const parsed = parseCalendarFile(text);
  if (!parsed.ok) {
    return apiFail(400, `calendar_file_${parsed.error.code}`, FILE_ERROR[parsed.error.code]);
  }
  return parsed.file;
}

export const loadAdminCalendarFileRoute = createRoute({
  method: 'post',
  path: `${P}/file`,
  tags: ['platform-dicts'],
  summary: '«Загрузить файл года»: приказ Министерства труда — сразу весь год',
  middleware: [requirePlatformAdmin] as const,
  request: { body: { required: true, content: json(AdminCalendarFileForm) } },
  responses: {
    200: {
      description: 'Год загружен, запись — в «Загрузках»; у скольких отчётов пересчитан срок',
      content: json(AdminCalendarChanged),
    },
    400: { description: 'Текст — не приказ или год не текущий и не следующий', content: error },
    409: {
      description: 'Календарь изменился, пока было открыто окно (`calendar_file_changed`)',
      content: error,
    },
    ...denied,
  },
});

export function loadAdminCalendarFileHandler(
  deps: ApiDeps,
): RouteHandler<typeof loadAdminCalendarFileRoute, AppEnv> {
  return async (c) => {
    const form = c.req.valid('json');
    const parsed = fileOf(form.text);
    // Номер и дата из окна — только когда в самом файле их нет.
    const file = parsed.orderNo
      ? parsed
      : { ...parsed, orderNo: form.orderNo, orderDate: form.orderNo ? form.orderDate : null };
    const today = todayOf(deps);
    const result = await adminTx(deps, c, async (tx) =>
      withRecalc(
        tx,
        await adminCalendarLoadFile(
          tx,
          { file, fileName: form.fileName, stamp: form.stamp },
          today,
        ),
      ),
    );
    if (!result.ok) {
      if (result.reason === 'changed')
        return apiFail(
          409,
          'calendar_file_changed',
          'Календарь изменился, пока было открыто окно. Выберите файл ещё раз',
        );
      const [y, next] = calendarAdminYears(today);
      return apiFail(400, 'calendar_file_year', 'Загрузить можно текущий или следующий год', {
        year: file.year,
        y,
        next,
      });
    }
    const { reports, pending } = await recalcQueued(deps, result.queued);
    return c.json({ recalculated: reports, pending }, 200);
  };
}

export const adminCalendarCopyPlanRoute = createRoute({
  method: 'get',
  path: `${P}/copy`,
  tags: ['platform-dicts'],
  summary: 'Что скопирует «Календарь на следующий год копированием»',
  middleware: [requirePlatformAdmin] as const,
  responses: {
    200: {
      description: 'Год, в который копируется, и дни текущего года «только в этом году»',
      content: json(AdminCalendarCopyPlan),
    },
    ...denied,
  },
});

export function adminCalendarCopyPlanHandler(
  deps: ApiDeps,
): RouteHandler<typeof adminCalendarCopyPlanRoute, AppEnv> {
  return async (c) => {
    const plan = await adminTx(deps, c, (tx) => adminCalendarCopyPlan(tx, todayOf(deps)));
    return c.json(plan, 200);
  };
}

export const adminCalendarCopyRoute = createRoute({
  method: 'post',
  path: `${P}/copy`,
  tags: ['platform-dicts'],
  summary: 'Создать календарь следующего года копированием текущего',
  middleware: [requirePlatformAdmin] as const,
  responses: {
    200: {
      description: 'Сколько дней скопировано; у скольких несданных отчётов пересчитан срок',
      content: json(AdminCalendarCopied),
    },
    ...denied,
  },
});

export function adminCalendarCopyHandler(
  deps: ApiDeps,
): RouteHandler<typeof adminCalendarCopyRoute, AppEnv> {
  return async (c) => {
    const result = await adminTx(deps, c, async (tx) => {
      const copied = await adminCalendarCopy(tx, todayOf(deps));
      return withRecalc(tx, copied, copied.ok && copied.copied > 0);
    });
    if (!result.ok) throw new RecordNotFoundError('platform_dict', 'calendar');
    const { ok: _, queued, ...body } = result;
    const { reports, pending } = await recalcQueued(deps, queued);
    return c.json({ ...body, recalculated: reports, pending }, 200);
  };
}

// ОТКЛОНЕНИЕ: docs/deviations.md#Д-6
export const adminCalendarHistoryRoute = createRoute({
  method: 'get',
  path: `${P}/history`,
  tags: ['platform-dicts'],
  summary: '«История изменений» календаря',
  middleware: [requirePlatformAdmin] as const,
  responses: {
    200: {
      description: `Последние ${DICT_HISTORY_SHOWN} записей, сначала новые, и сколько их всего`,
      content: json(AdminDictHistory),
    },
    ...denied,
  },
});

export function adminCalendarHistoryHandler(
  deps: ApiDeps,
): RouteHandler<typeof adminCalendarHistoryRoute, AppEnv> {
  return async (c) => {
    const history = await adminTx(deps, c, (tx) => adminCalendarHistory(tx, DICT_HISTORY_SHOWN));
    const body: AdminDictHistory = {
      total: history.total,
      items: history.items.map((h) => ({ ...h, at: h.at.toISOString() })),
    };
    return c.json(body, 200);
  };
}
