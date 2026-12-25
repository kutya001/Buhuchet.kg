import {
  CAL_PLACES,
  CAL_RANGE_MAX_DAYS,
  CAL_STAT_REPORT_STATUSES,
  diffDays,
  REPORT_ACTS,
  REPORT_STATUSES,
} from '@buhuchet/domain';
import { z } from 'zod';
import { IsoDate, Tyiyn, Uuid } from './common';
import { SeriesRuleBody, SeriesState, TaskStatusCode, TaskTerm } from './tasks';

/*
 * Календарь событий (доработки 29.11.2026: «Главная», «Отчеты для сдачи» → «Календарь», «Задачи» →
 * «Календарь»; прототип v172–v175 modules/calendar.js) и «Ждут моих действий» «Главной» (прототип
 * modules/home.js `homeActList`). Сервер отдаёт то, что сотрудник видит в списках, за период; какое
 * событие в каком дне, фильтры и числа считает интерфейс правилами `@buhuchet/domain`
 * (calendar/events.ts) — поэтому число в клетке всегда равно строкам среза.
 */

export const CalendarPlace = z.enum(CAL_PLACES);
export type CalendarPlace = z.infer<typeof CalendarPlace>;

/** Период запроса: не длиннее сетки месяца (6 недель), «по» не раньше «с». */
export const CalendarEventsQuery = z
  .object({ place: CalendarPlace.default('home'), from: IsoDate, to: IsoDate })
  .refine(
    // Неверную дату уже назвала проверка поля: дальше её не считаем.
    (q) =>
      !IsoDate.safeParse(q.from).success ||
      !IsoDate.safeParse(q.to).success ||
      (q.from <= q.to && diffDays(q.to, q.from) < CAL_RANGE_MAX_DAYS),
    {
      message: 'calendar_range',
      path: ['to'],
    },
  );

/** Отчёт: сроки, сумма, статус и подпись периода («Октябрь 2026», «III квартал 2026»). */
export const CalendarReport = z.object({
  id: Uuid,
  contractorId: Uuid,
  contractorName: z.string(),
  typeCode: z.string(),
  typeShort: z.string(),
  /** Район дополнительного места учёта (доработки 11.12.2026, места учёта, П4) — только в строке дня. */
  place: z.string().nullable().optional(),
  act: z.enum(REPORT_ACTS),
  status: z.enum(REPORT_STATUSES),
  /** Статус «Статистики»: «Сдан» делится на «Ждёт подтверждения» и «Подтверждено». */
  stat: z.enum(CAL_STAT_REPORT_STATUSES),
  periodLabel: z.string(),
  due: IsoDate,
  payDue: IsoDate.nullable(),
  amount: Tyiyn,
  paid: Tyiyn,
  overdue: z.boolean(),
  payOverdue: z.boolean(),
  /** Срок сдачи перенесён с нерабочего дня (не вручную) — «Производственный календарь», «Ваши сроки». */
  dueMoved: z.boolean().optional(),
  responsibleId: Uuid.nullable(),
  responsibleName: z.string().nullable(),
});
export type CalendarReport = z.infer<typeof CalendarReport>;

/** Отчёт, которого ещё нет (≈): контрагент, вид, период и срок по назначению. */
export const CalendarForecast = z.object({
  contractorId: Uuid,
  contractorName: z.string(),
  typeCode: z.string(),
  typeShort: z.string(),
  periodStart: IsoDate,
  periodLabel: z.string(),
  due: IsoDate,
  responsibleId: Uuid.nullable(),
  responsibleName: z.string().nullable(),
});
export type CalendarForecast = z.infer<typeof CalendarForecast>;

export const CalendarTask = z.object({
  id: Uuid,
  title: z.string(),
  term: TaskTerm,
  date: IsoDate,
  status: TaskStatusCode,
  overdue: z.boolean(),
  executorId: Uuid,
  executorName: z.string(),
  authorId: Uuid,
  contractorId: Uuid.nullable(),
  contractorName: z.string().nullable(),
  category: z.string(),
  categoryName: z.string(),
  /** Задача серии повторов: значок «↻» у названия. */
  series: z.boolean(),
});
export type CalendarTask = z.infer<typeof CalendarTask>;

/** Действующая серия: правило и что поставлено — будущие даты считает интерфейс. */
export const CalendarSeries = z.object({
  id: Uuid,
  title: z.string(),
  rule: SeriesRuleBody,
  start: IsoDate,
  term: TaskTerm,
  state: SeriesState,
  lastDate: IsoDate.nullable(),
  made: z.number().int().nonnegative(),
  executorId: Uuid,
  executorName: z.string(),
  authorId: Uuid,
  contractorId: Uuid.nullable(),
  contractorName: z.string().nullable(),
  category: z.string(),
  categoryName: z.string(),
});
export type CalendarSeries = z.infer<typeof CalendarSeries>;

const Option = z.object({ id: z.string(), name: z.string() });

/** События периода в области сотрудника и что ему можно в календаре. */
export const CalendarData = z.object({
  place: CalendarPlace,
  from: IsoDate,
  to: IsoDate,
  today: IsoDate,
  /** «Учёт оплаты налогов» включён — есть оплаты. */
  taxpay: z.boolean(),
  /** Модуль «Задачи» включён — есть задачи, повторы и мини-кнопка «Задачи». */
  tasksOn: z.boolean(),
  /** Видит чужое: «Чьё» и «Сотрудник» в «Фильтрах» (прототип `calSeeOthers`). */
  seeOthers: z.boolean(),
  /** «По сотрудникам» «Статистики»: отчёты — область «Все», задачи — «Видеть задачи всех». */
  seeReportsAll: z.boolean(),
  seeTasksAll: z.boolean(),
  /** «+ Задача» в срезе одного дня и «Поставленные мной» в «Задачах»: право «Ставить задачи». */
  taskCreate: z.boolean(),
  reports: z.array(CalendarReport),
  forecast: z.array(CalendarForecast),
  tasks: z.array(CalendarTask),
  series: z.array(CalendarSeries),
  /** Списки «Фильтров»: сотрудники, контрагенты, виды отчётов, категории задач. */
  options: z.object({
    employees: z.array(Option),
    contractors: z.array(Option),
    reportTypes: z.array(Option),
    categories: z.array(Option),
  }),
});
export type CalendarData = z.infer<typeof CalendarData>;

/** Строка «Ждут моих действий»: что открыть по нажатию и две строки текста. */
export const HomeWaitingItem = z.object({
  kind: z.enum([
    // Предложение от ИИ ждёт «Принять»; текст клиенту принят, осталось отправить (доработки 25.12.2026).
    'ai_prop',
    'ai_send',
    'report_fix',
    'task_rework',
    'task_confirm',
    'series_stopped',
    'report_confirm',
  ]),
  id: Uuid,
  /** Первая строка: «ЕН · ОсОО Альфа» или название задачи. */
  title: z.string(),
  /** Причина возврата или остановки, кто выполнил или сдал. */
  reason: z.string(),
  who: z.string().nullable(),
  /** Контрагент остановленного повтора: строка «Контрагент» окна повтора (прототип `calSerDlg`). */
  contractorName: z.string().nullable().optional(),
  /** Предложение от ИИ: вид и день, когда оно закроется без ответа. */
  ai: z.object({ kind: z.string(), till: z.iso.date() }).optional(),
});
export type HomeWaitingItem = z.infer<typeof HomeWaitingItem>;

export const HomeWaiting = z.object({ items: z.array(HomeWaitingItem) });
export type HomeWaiting = z.infer<typeof HomeWaiting>;
