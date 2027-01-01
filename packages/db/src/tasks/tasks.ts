import { changeVia, type ChangeVia } from '../context';
import {
  auditActorName,
  scaleStatuses,
  type HistoryChange,
  type HistoryValue,
  type IsoDate,
  type ListQuery,
  type StatusCause,
  type TaskStatus,
  type TaskTerm,
  type YearMonth,
} from '@buhuchet/domain';
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Tx } from '../client';
import { assertMonthOpen, monthLock } from '../mgmt/closing/month-lock';
import { moveSourceFiles } from '../files/files';
import { updateWithHistory, writeHistory } from '../history';
import {
  auditActorValue,
  selectListExport,
  selectListPage,
  selectListValues,
  type ListColumns,
  type ListFrom,
  type ListPageResult,
  type ListTexts,
  type ListWindowFields,
} from '../list';
import {
  auditLog,
  contractors,
  employees,
  files,
  orgSettings,
  projects,
  statusHistory,
  taskCategories,
  taskComments,
  tasks,
  users,
} from '../schema';
import { dateLiteral, dictLiteral, textLiteral } from '../sql-text';
import type { AuditRecord } from '../staff/staff';
import { writeStatusChange } from '../status';
import {
  moveContractorSeries,
  moveEmployeeSeries,
  seriesTextTable,
  type SeriesTextRow,
} from './task-series';
import { actingId, actingName, mineSql } from '../staff/substitutions';

/**
 * Модуль «Задачи» (задача 2.23): ручные задачи организации из контекста `withOrgContext` (RLS).
 * Кто какие задачи видит — условие `taskVisibility` (ТЗ «Права»: свои — все сотрудники, все — право
 * «Видеть задачи всех», ждущие подтверждения — право «Подтверждать задачи»); вкладки, срок «с текущего
 * месяца» и плашка «На подтверждении» — как `renderTasks` прототипа. Правка — с историей `task`
 * (`updateWithHistory`), смена статуса — в «Истории статусов» (шкала `task`), в той же транзакции.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Открытая задача — её ещё делают (как `taskOpen` в @buhuchet/domain). */
const OPEN_SQL = sql`${tasks.status} in ('todo', 'in_progress', 'rework')`;

/** Просрочена: открыта, а срок прошёл (как `taskOverdue`). */
function overdueSql(today: IsoDate): SQL {
  return sql`(${OPEN_SQL} and ${tasks.dueDate} < ${today}::date)`;
}

/** Кто смотрит: сотрудник и его права «Видеть задачи всех» и «Подтверждать задачи». */
export interface TaskViewer {
  employeeId: string;
  all: boolean;
  canConfirm: boolean;
}

/**
 * Какие задачи видит сотрудник (прототип `taskScope`): с правом «Видеть задачи всех» — все; иначе свои
 * (исполнитель или постановщик) и — с правом «Подтверждать задачи» — все ждущие подтверждения.
 * undefined — все задачи организации (их отсекает RLS).
 */
export function taskVisibility(v: TaskViewer): SQL | undefined {
  if (v.all) return undefined;
  return or(
    mineSql(tasks.executorEmployeeId, v.employeeId),
    eq(tasks.authorEmployeeId, v.employeeId),
    v.canConfirm ? eq(tasks.status, 'on_confirm') : undefined,
  );
}

const executor = alias(employees, 'task_executor');
const author = alias(employees, 'task_author');
const confirmer = alias(employees, 'task_confirmer');
const reworker = alias(employees, 'task_reworker');
const creator = alias(employees, 'task_creator');
const updater = alias(employees, 'task_updater');

/** Есть ли у задачи загруженный файл (блок «Файлы» задачи, источник `task`). */
const HAS_FILE = sql<boolean>`exists (select 1 from ${files} where ${files.sourceKind} = 'task' and ${files.sourceId} = ${tasks.id} and ${files.state} = 'ready')`;

/** Последняя смена статуса задачи: поле записи «Истории статусов» (шкала в списке — под статусом). */
const lastStatus = (field: SQL) =>
  sql`(select ${field} from ${statusHistory} where ${statusHistory.scale} = 'task' and ${statusHistory.entityId} = ${tasks.id} order by ${statusHistory.at} desc, ${statusHistory.id} desc limit 1)`;
const LAST_STATUS_AT = lastStatus(sql`${statusHistory.at}`);
const LAST_STATUS_USER = lastStatus(sql`${statusHistory.actorUserId}`);
const LAST_STATUS_NAME = lastStatus(
  sql`(select e.short_name from ${employees} e where e.user_id = ${statusHistory.actorUserId})`,
);

function rowFields() {
  return {
    id: tasks.id,
    title: tasks.title,
    categoryCode: tasks.categoryCode,
    categoryName: taskCategories.name,
    contractorId: tasks.contractorId,
    contractorName: contractors.name,
    contractorResponsibleId: contractors.responsibleEmployeeId,
    projectId: tasks.projectId,
    projectName: projects.name,
    executorId: tasks.executorEmployeeId,
    executorName: executor.shortName,
    authorId: tasks.authorEmployeeId,
    authorName: author.shortName,
    term: tasks.term,
    dueDate: tasks.dueDate,
    needFile: tasks.needFile,
    confirm: tasks.confirm,
    status: tasks.status,
    doneAt: tasks.doneAt,
    hasFile: HAS_FILE,
    confirmedById: tasks.confirmedByEmployeeId,
    confirmedByName: confirmer.shortName,
    statusAt: sql<Date | null>`${LAST_STATUS_AT}`.mapWith((v) => (v == null ? null : new Date(v))),
    statusUser: sql<string | null>`${LAST_STATUS_USER}`,
    statusName: sql<string | null>`${LAST_STATUS_NAME}`,
    seriesId: tasks.seriesId,
    createdAt: tasks.createdAt,
    createdBy: tasks.createdBy,
    createdByName: creator.shortName,
    updatedAt: tasks.updatedAt,
    updatedBy: tasks.updatedBy,
    updatedByName: updater.shortName,
    version: tasks.version,
  };
}

/** Задачи с категорией, контрагентом, исполнителем, постановщиком и именами «Создал», «Изменил». */
function fromTasks(tx: Tx, fields: object) {
  return tx
    .select(fields as Record<string, SQL>)
    .from(tasks)
    .innerJoin(taskCategories, eq(taskCategories.code, tasks.categoryCode))
    .leftJoin(contractors, eq(contractors.id, tasks.contractorId))
    .leftJoin(projects, eq(projects.id, tasks.projectId))
    .innerJoin(executor, eq(executor.id, tasks.executorEmployeeId))
    .innerJoin(author, eq(author.id, tasks.authorEmployeeId))
    .leftJoin(confirmer, eq(confirmer.id, tasks.confirmedByEmployeeId))
    .leftJoin(creator, eq(creator.userId, tasks.createdBy))
    .leftJoin(updater, eq(updater.userId, tasks.updatedBy))
    .$dynamic();
}

type RowData = Record<keyof ReturnType<typeof rowFields>, unknown>;

/** Строка списка задач. */
export interface TaskRow {
  id: string;
  title: string;
  category: { code: string; name: string };
  /** null — общая задача. */
  contractor: { id: string; name: string; responsibleEmployeeId: string | null } | null;
  /** Проект контрагента (задача 2.26); null — без проекта. */
  project: { id: string; name: string } | null;
  executor: { id: string; shortName: string };
  author: { id: string; shortName: string };
  term: TaskTerm;
  dueDate: IsoDate;
  needFile: boolean;
  confirm: boolean;
  status: TaskStatus;
  doneAt: Date | null;
  /** Есть ли загруженный файл. */
  hasFile: boolean;
  confirmedBy: { id: string; shortName: string } | null;
  /** Последняя смена статуса: когда и кем (null — система). */
  lastStatus: { at: Date; by: string | null } | null;
  /** Серия повтора (доработки 28.11.2026); разовая — null. */
  seriesId: string | null;
  /** Правило серии словами — в списке (у карточки — из серии); разовая — null. */
  repeat: string | null;
  audit: AuditRecord;
  version: number;
}

function toRow(r: RowData): TaskRow {
  const contractorId = r.contractorId as string | null;
  const projectId = r.projectId as string | null;
  const confirmedById = r.confirmedById as string | null;
  return {
    id: r.id as string,
    title: r.title as string,
    category: { code: r.categoryCode as string, name: r.categoryName as string },
    contractor: contractorId
      ? {
          id: contractorId,
          name: (r.contractorName as string | null) ?? '',
          responsibleEmployeeId: r.contractorResponsibleId as string | null,
        }
      : null,
    project: projectId ? { id: projectId, name: (r.projectName as string | null) ?? '' } : null,
    executor: { id: r.executorId as string, shortName: (r.executorName as string) ?? '' },
    author: { id: r.authorId as string, shortName: (r.authorName as string) ?? '' },
    term: r.term as TaskTerm,
    dueDate: r.dueDate as IsoDate,
    needFile: r.needFile as boolean,
    confirm: r.confirm as boolean,
    status: r.status as TaskStatus,
    doneAt: (r.doneAt as Date | null) ?? null,
    hasFile: Boolean(r.hasFile),
    confirmedBy: confirmedById
      ? { id: confirmedById, shortName: (r.confirmedByName as string | null) ?? '' }
      : null,
    lastStatus: r.statusAt
      ? {
          at: r.statusAt as Date,
          by: auditActorName(r.statusUser as string | null, r.statusName as string | null),
        }
      : null,
    seriesId: (r.seriesId as string | null) ?? null,
    repeat: ((r as Record<string, unknown>).repeat as string | null | undefined) ?? null,
    audit: {
      createdAt: r.createdAt as Date,
      createdBy: auditActorName(r.createdBy as string | null, r.createdByName as string | null),
      updatedAt: r.updatedAt as Date,
      updatedBy: auditActorName(r.updatedBy as string | null, r.updatedByName as string | null),
    },
    version: r.version as number,
  };
}

/*
 * Список задач (задача 2.24): выборка `tl` — ручные задачи с вычисленными «открыта», «просрочена» и
 * «есть файл». Регулярных задач по отчётам нет (решение заказчика 17.11.2026, ТЗ «Доработки
 * 17.11.2026»): отчёты — только в «Отчетах для сдачи».
 */

/** Столбец выборки списка `tl`. */
const tl = (name: string) => sql.raw(`"tl"."${name}"`);
const TL = {
  id: tl('id'),
  title: tl('title'),
  categoryCode: tl('category_code'),
  contractorId: tl('contractor_id'),
  projectId: tl('project_id'),
  executorId: tl('executor_id'),
  authorId: tl('author_id'),
  term: tl('term'),
  dueDate: tl('due_date'),
  needFile: tl('need_file'),
  confirm: tl('confirm'),
  status: tl('status'),
  doneAt: tl('done_at'),
  confirmedById: tl('confirmed_by_id'),
  open: tl('is_open'),
  overdue: tl('is_overdue'),
  hasFile: tl('has_file'),
  seriesId: tl('series_id'),
  lateDays: tl('late_days'),
  comments: tl('comments'),
  description: tl('description'),
  createdAt: tl('created_at'),
  createdBy: tl('created_by'),
  updatedAt: tl('updated_at'),
  updatedBy: tl('updated_by'),
  version: tl('version'),
};

/** «Поставлена»: дата создания задачи по Бишкеку (аудит полей, доработки 20.12.2026, П5). */
const CREATED_ON = sql`(${TL.createdAt} at time zone 'Asia/Bishkek')::date`;
/** Что нужно выборке: сегодня по Бишкеку, тексты словаря. */
export interface TaskSourceOptions {
  t: ListTexts;
  today: IsoDate;
  /** Правила серий словами (`seriesTexts`): значок «↻», столбец «Повтор» и его ячейка в Excel. */
  series?: readonly SeriesTextRow[];
  /**
   * Условие на строки `tasks` до выборки: таблица среза вкладки «Календарь» — область календаря и
   * события периода (`calendarTaskListWhere`). Область смотрит на ответственного контрагента —
   * `contractors` присоединён.
   */
  where?: SQL;
}

/** Выборка `tl`: ручные задачи с «открыта», «просрочена» и «есть файл». */
function taskListSource(o: TaskSourceOptions): SQL {
  return sql`(select ${tasks.id} as id,
    ${tasks.title} as title, ${tasks.categoryCode} as category_code, ${tasks.contractorId} as contractor_id,
    ${tasks.projectId} as project_id, ${tasks.executorEmployeeId} as executor_id, ${tasks.authorEmployeeId} as author_id, ${tasks.term}::text as term,
    ${tasks.dueDate} as due_date, ${tasks.needFile} as need_file, ${tasks.confirm} as confirm,
    ${tasks.status}::text as status, ${tasks.doneAt} as done_at, ${tasks.confirmedByEmployeeId} as confirmed_by_id,
    ${OPEN_SQL} as is_open, ${overdueSql(o.today)} as is_overdue, ${HAS_FILE} as has_file,
    ${tasks.seriesId} as series_id,
    case when ${overdueSql(o.today)} then ${dateLiteral(o.today)} - ${tasks.dueDate} end as late_days,
    (select count(*)::int from ${taskComments} c where c.org_id = ${tasks.orgId} and c.task_id = ${tasks.id}) as comments,
    ${tasks.description} as description,
    ${tasks.createdAt} as created_at, ${tasks.createdBy} as created_by, ${tasks.updatedAt} as updated_at,
    ${tasks.updatedBy} as updated_by, ${tasks.version} as version
    from ${tasks}${
      o.where
        ? sql` left join ${contractors} on ${contractors.id} = ${tasks.contractorId} where ${o.where}`
        : sql``
    })`;
}

/** Выборка `tl` с категорией, контрагентом, исполнителем, постановщиком и именами «Создал», «Изменил». */
function fromTaskList(tx: Tx, fields: object, o: TaskSourceOptions) {
  return tx
    .select(fields as Record<string, SQL>)
    .from(sql`${taskListSource(o)} as "tl"`)
    .leftJoin(taskCategories, sql`${taskCategories.code} = ${TL.categoryCode}`)
    .leftJoin(contractors, sql`${contractors.id} = ${TL.contractorId}`)
    .leftJoin(projects, sql`${projects.id} = ${TL.projectId}`)
    .leftJoin(executor, sql`${executor.id} = ${TL.executorId}`)
    .leftJoin(author, sql`${author.id} = ${TL.authorId}`)
    .leftJoin(confirmer, sql`${confirmer.id} = ${TL.confirmedById}`)
    .leftJoin(creator, sql`${creator.userId} = ${TL.createdBy}`)
    .leftJoin(updater, sql`${updater.userId} = ${TL.updatedBy}`)
    .leftJoin(sql`${seriesTextTable(o.series ?? [])} as "st"`, sql`"st"."id" = ${TL.seriesId}`)
    .$dynamic();
}

/** Правило серии словами из таблицы текстов `st`. */
const SERIES_TEXT = sql.raw(`"st"."text"`);

const taskListFrom =
  (tx: Tx, o: TaskSourceOptions): ListFrom =>
  (fields) =>
    fromTaskList(tx, fields, o);

/** Последняя смена статуса задачи (шкала в списке — под статусом). */
const listLastStatus = (field: SQL) =>
  sql`(select ${field} from ${statusHistory} where ${statusHistory.scale} = 'task' and ${statusHistory.entityId} = ${TL.id} order by ${statusHistory.at} desc, ${statusHistory.id} desc limit 1)`;

/** Категория задачи. */
function categoryName(): SQL {
  return sql`${taskCategories.name}`;
}

function listFields() {
  const moment = (v: unknown) => (v == null ? null : new Date(v as string));
  return {
    id: sql<string>`${TL.id}`,
    title: sql<string>`${TL.title}`,
    categoryCode: sql<string>`${TL.categoryCode}`,
    categoryName: categoryName(),
    contractorId: sql<string | null>`${TL.contractorId}`,
    contractorName: contractors.name,
    contractorResponsibleId: contractors.responsibleEmployeeId,
    projectId: sql<string | null>`${TL.projectId}`,
    projectName: projects.name,
    executorId: sql<string | null>`${TL.executorId}`,
    executorName: executor.shortName,
    authorId: sql<string | null>`${TL.authorId}`,
    authorName: author.shortName,
    term: sql<string>`${TL.term}`,
    dueDate: sql<string>`${TL.dueDate}::text`,
    needFile: sql<boolean>`${TL.needFile}`,
    confirm: sql<boolean>`${TL.confirm}`,
    status: sql<string>`${TL.status}`,
    doneAt: sql<Date | null>`${TL.doneAt}`.mapWith(moment),
    hasFile: sql<boolean>`${TL.hasFile}`,
    confirmedById: sql<string | null>`${TL.confirmedById}`,
    confirmedByName: confirmer.shortName,
    seriesId: sql<string | null>`${TL.seriesId}`,
    repeat: sql<string | null>`${SERIES_TEXT}`,
    open: sql<boolean>`${TL.open}`,
    overdue: sql<boolean>`${TL.overdue}`,
    lateDays: sql<number | null>`${TL.lateDays}`,
    comments: sql<number>`${TL.comments}`,
    description: sql<string>`${TL.description}`,
    createdOn: sql<string>`${CREATED_ON}::text`,
    statusAt: sql<Date | null>`${listLastStatus(sql`${statusHistory.at}`)}`.mapWith(moment),
    statusUser: sql<string | null>`${listLastStatus(sql`${statusHistory.actorUserId}`)}`,
    statusName: sql<string | null>`${listLastStatus(
      sql`(select e.short_name from ${employees} e where e.user_id = ${statusHistory.actorUserId})`,
    )}`,
    createdAt: sql<Date>`${TL.createdAt}`.mapWith(moment),
    createdBy: sql<string | null>`${TL.createdBy}`,
    createdByName: creator.shortName,
    updatedAt: sql<Date>`${TL.updatedAt}`.mapWith(moment),
    updatedBy: sql<string | null>`${TL.updatedBy}`,
    updatedByName: updater.shortName,
    version: sql<number>`${TL.version}`,
  };
}

type ListRowData = Record<keyof ReturnType<typeof listFields>, unknown>;

/**
 * Строка списка: ручная задача с отметками «открыта» и «просрочена»; аудит полей (доработки 20.12.2026,
 * П5; прототип v214 taskCols `late`, `ncom`, `created`, `desc`) — дней просрочки, комментариев, когда
 * поставлена (дата по Бишкеку) и описание.
 */
export type TaskListRow = TaskRow & {
  kind: 'manual';
  open: boolean;
  overdue: boolean;
  lateDays: number | null;
  comments: number;
  createdOn: IsoDate;
  description: string;
};

function toListRow(r: ListRowData): TaskListRow {
  return {
    ...toRow(r as unknown as RowData),
    kind: 'manual',
    open: Boolean(r.open),
    overdue: Boolean(r.overdue),
    lateDays: r.lateDays == null ? null : Number(r.lateDays),
    comments: Number(r.comments ?? 0),
    createdOn: r.createdOn as IsoDate,
    description: (r.description as string | null) ?? '',
  };
}

/** Порядок статусов в сортировке — по шкале задачи. */
const STATUS_ORDER = sql.raw(
  `case "tl"."status" ${scaleStatuses('task')
    .map((s, i) => `when '${s}' then ${i}`)
    .join(' ')} end`,
);

const CREATED_BY = auditActorValue(TL.createdBy, creator.shortName);

/** Срок, как на экране: у задачи на месяц — «до 31.10.2026». */
function dueText(t: ListTexts): SQL {
  const date = sql`to_char(${TL.dueDate}, 'DD.MM.YYYY')`;
  return sql`case when ${TL.term} = 'month' then replace(${dictLiteral(t('task.date.month'))}, '{date}', ${date}) else ${date} end`;
}

/** Отметка «Подтверждение» (прототип `taskConfTxt`): «Не требуется», «Подтвердил …», «Требуется». */
function confirmText(t: ListTexts): SQL {
  const by = (name: SQL) =>
    sql`replace(${dictLiteral(t('task.confirm.confirmed'))}, '{name}', ${name})`;
  return sql`case when not ${TL.confirm} then ${dictLiteral(t('task.confirm.not_required'))}
    when ${TL.status} = 'confirmed' and ${confirmer.shortName} is not null then ${by(sql`${confirmer.shortName}`)}
    else ${dictLiteral(t('task.confirm.required'))} end`;
}

const CONFIRM_VALUE = sql`case when not ${TL.confirm} then 'not_required'
  when ${TL.status} = 'confirmed' and ${TL.confirmedById} is not null then 'confirmed:' || ${TL.confirmedById}::text
  else 'required' end`;

const yesNo = (t: ListTexts, value: SQL) =>
  sql`case when ${value} then ${dictLiteral(t('task.yes'))} else ${dictLiteral(t('task.no'))} end`;

/**
 * Столбцы списка задач на сервере (ТЗ «Задачи» → «Общие задачи в списке», «Столбцы, видимые по
 * умолчанию»; прототип `taskCols`): ключи — как у столбцов экрана. «Общие задачи» в фильтре по
 * контрагенту — первым значением, «Вид задачи» — для фильтра, группировки и выгрузки; «Проект» —
 * проект задачи (задача 2.26; прототип `taskCols`: `proj`). Столбца «Тип задачи» нет: регулярных задач
 * по отчётам нет (решение заказчика 17.11.2026).
 */
export function taskListColumns(t: ListTexts): ListColumns {
  return {
    title: { type: 'text', label: 'task.col.title', value: TL.title },
    cp: {
      type: 'enum',
      label: 'task.col.cp',
      value: sql`coalesce(${TL.contractorId}::text, 'general')`,
      display: sql`coalesce(${contractors.name}, ${dictLiteral(t('task.cp.general_filter'))})`,
      // На экране у общей задачи — «Общая» (по нему ищет поиск), в Excel колонка контрагента пустая
      // (ТЗ «Задачи» → «Общие задачи в списке»).
      searchDisplay: sql`coalesce(${contractors.name}, ${dictLiteral(t('task.cp.general'))})`,
      exportDisplay: contractors.name,
      digits: contractors.inn,
      // «Общие задачи» — первыми (прототип: pin), остальные — по названию по-русски.
      sort: {
        value: sql`(${TL.contractorId} is not null, ${contractors.name} collate app.ru_natural)`,
        text: false,
      },
    },
    proj: {
      type: 'enum',
      label: 'task.col.proj',
      value: TL.projectId,
      display: projects.name,
      sort: { value: projects.name, text: true },
    },
    cat: {
      type: 'enum',
      label: 'task.col.cat',
      value: TL.categoryCode,
      display: categoryName(),
      sort: { value: categoryName(), text: true },
    },
    exec: {
      type: 'enum',
      label: 'task.col.exec',
      value: TL.executorId,
      display: executor.shortName,
      sort: { value: executor.shortName, text: true },
    },
    // «Замещаю» — чьи это дела у заместителя (доработки 26.12.2026, П4).
    acting: {
      type: 'enum',
      label: 'staff.dep.col',
      value: actingId(TL.executorId),
      display: actingName(TL.executorId),
    },
    date: { type: 'date', label: 'task.col.date', value: TL.dueDate, display: dueText(t) },
    status: {
      type: 'enum',
      label: 'task.col.status',
      value: TL.status,
      display: sql`case ${TL.status} ${sql.join(
        scaleStatuses('task').map(
          (s) => sql`when ${textLiteral(s)} then ${dictLiteral(t(`status.task.${s}`))}`,
        ),
        sql` `,
      )} end`,
      sort: { value: STATUS_ORDER, text: false },
    },
    needFile: {
      type: 'enum',
      label: 'task.col.need_file',
      value: sql`case when ${TL.needFile} then 'yes' else 'no' end`,
      display: yesNo(t, TL.needFile),
    },
    doneAt: {
      type: 'date',
      label: 'task.col.done_at',
      value: sql`(${TL.doneAt} at time zone 'Asia/Bishkek')::date`,
    },
    file: {
      type: 'enum',
      label: 'task.col.file',
      value: sql`case when not ${TL.needFile} then null when ${TL.hasFile} then 'attached' else 'needed' end`,
      display: sql`case when not ${TL.needFile} then null when ${TL.hasFile} then ${dictLiteral(t('task.file.attached'))} else ${dictLiteral(t('task.file.needed'))} end`,
    },
    by: {
      type: 'enum',
      label: 'task.col.by',
      value: TL.authorId,
      display: author.shortName,
      sort: { value: author.shortName, text: true },
    },
    confirm: {
      type: 'enum',
      label: 'task.col.confirm',
      value: CONFIRM_VALUE,
      display: confirmText(t),
    },
    scope: {
      type: 'enum',
      label: 'task.col.scope',
      value: sql`case when ${TL.contractorId} is null then 'general' else 'contractor' end`,
      display: sql`case when ${TL.contractorId} is null then ${dictLiteral(t('task.scope.general'))} else ${dictLiteral(t('task.scope.contractor'))} end`,
    },
    term: {
      type: 'enum',
      label: 'task.col.term',
      value: TL.term,
      display: sql`case when ${TL.term} = 'month' then ${dictLiteral(t('task.term.month'))} else ${dictLiteral(t('task.term.day'))} end`,
    },
    // «Повтор» (доработки 28.11.2026, блок 4, пункт 1; прототип `taskCols`: rep): фильтр и группы —
    // «Повторяющиеся» и «Разовые», на экране, в поиске и в Excel — правило словами.
    rep: {
      type: 'enum',
      label: 'task.col.repeat',
      value: sql`case when ${TL.seriesId} is null then 'one' else 'repeat' end`,
      display: sql`case when ${TL.seriesId} is null then ${dictLiteral(t('task.repeat.one'))} else ${dictLiteral(t('task.repeat.many'))} end`,
      searchDisplay: sql`coalesce(${SERIES_TEXT}, '')`,
      exportDisplay: sql`coalesce(${SERIES_TEXT}, '')`,
    },
    open: {
      type: 'enum',
      label: 'task.col.open',
      value: sql`case when ${TL.open} then 'yes' else 'no' end`,
      display: yesNo(t, TL.open),
    },
    // Аудит полей (доработки 20.12.2026, П5; прототип v214 taskCols).
    late: { type: 'int', label: 'task.col.late', value: TL.lateDays },
    ncom: { type: 'int', label: 'task.col.comments', value: TL.comments },
    created: { type: 'date', label: 'task.col.created', value: CREATED_ON },
    desc: { type: 'text', label: 'task.col.desc', value: TL.description },
    createdAt: { type: 'datetime', label: 'grid.col.created_at', value: TL.createdAt },
    updatedAt: { type: 'datetime', label: 'grid.col.updated_at', value: TL.updatedAt },
    createdBy: { type: 'enum', label: 'grid.col.created_by', value: CREATED_BY },
    updatedBy: {
      type: 'enum',
      label: 'grid.col.updated_by',
      value: sql`coalesce(${auditActorValue(TL.updatedBy, updater.shortName)}, ${CREATED_BY})`,
    },
  };
}

/** Вкладки модуля (прототип `taskTabs`). */
/** `cal` — таблица среза вкладки «Календарь»: строки отбирает `where` выборки, а не вкладка. */
export const TASK_TABS = ['mine', 'byme', 'all', 'overdue', 'cal'] as const;
export type TaskTab = (typeof TASK_TABS)[number];

export interface TaskListOptions extends TaskSourceOptions {
  viewer: TaskViewer;
  tab: TaskTab;
}

/** Первый день месяца даты. */
const monthStartOf = (date: IsoDate): IsoDate => `${date.slice(0, 7)}-01`;

/**
 * Какие строки выборки видит сотрудник (прототип `taskScope`): с правом «Видеть задачи всех» — все;
 * иначе свои (исполнитель или постановщик) и — с правом «Подтверждать задачи» — все, ждущие
 * подтверждения.
 */
function listVisibility(v: TaskViewer): SQL | undefined {
  if (v.all) return undefined;
  return or(
    mineSql(TL.executorId, v.employeeId),
    sql`${TL.authorId} = ${v.employeeId}`,
    v.canConfirm ? sql`${TL.status} = 'on_confirm'` : undefined,
  );
}

/** Фильтр «Статус» выбирает «На подтверждении» (плашка): тогда вкладка и месяц не сужают список. */
function pendingFilter(query: Pick<ListQuery, 'filters'>): boolean {
  const f = query.filters.status;
  return !!f && f.type === 'enum' && f.vals.includes('on_confirm');
}

/**
 * Условие списка (прототип `renderTasks` → rows): видимость; вкладка — «Мои» (исполнитель), «Поставленные
 * мной» (постановщик), «Все», «Просроченные» (все просроченные); остальные вкладки — с текущего
 * месяца, вперёд и всё просроченное. Плашка «На подтверждении» (фильтр статуса) показывает все видимые
 * ждущие задачи.
 */
function listScope(query: Pick<ListQuery, 'filters'>, o: TaskListOptions): SQL | undefined {
  if (o.tab === 'cal') return o.where ? undefined : sql`false`;
  const visible = listVisibility(o.viewer);
  if (o.tab === 'overdue') return and(visible, sql`${TL.overdue}`);
  if (pendingFilter(query)) return visible;
  const tab =
    o.tab === 'mine'
      ? mineSql(TL.executorId, o.viewer.employeeId)
      : o.tab === 'byme'
        ? sql`${TL.authorId} = ${o.viewer.employeeId}`
        : undefined;
  const fromMonth = sql`(${TL.dueDate} >= ${dateLiteral(monthStartOf(o.today))} or ${TL.overdue})`;
  // «Поставленные мной» — все поставленные, даже вне видимости (прототип: TASKS.filter(by === me)).
  return o.tab === 'byme' ? and(tab, fromMonth) : and(visible, tab, fromMonth);
}

const TASK_NATURAL = [TL.createdAt, TL.id];

/** Страница списка задач: сортировка, страница, фильтры, поиск и группы — на сервере. */
export async function listTasksPage(
  tx: Tx,
  query: ListQuery,
  o: TaskListOptions,
): Promise<ListPageResult<TaskListRow>> {
  const fields = listFields();
  const page = await selectListPage({
    query,
    columns: taskListColumns(o.t),
    natural: TASK_NATURAL,
    scope: listScope(query, o),
    select: ({ window, where, orderBy, limit, offset }) =>
      fromTaskList(tx, { ...fields, ...window } as typeof fields & ListWindowFields, o)
        .where(where)
        .orderBy(...orderBy)
        .limit(limit)
        .offset(offset) as unknown as Promise<
        (ListRowData & {
          listTotal: number;
          listTotals: Record<string, number> | null;
          listGroups: string[] | null;
        })[]
      >,
    from: taskListFrom(tx, o),
  });
  return { ...page, rows: page.rows.map((r) => toListRow(r as ListRowData)) };
}

/** Значения столбца для фильтра-галочек — в той же области и вкладке. */
export function listTaskValues(
  tx: Tx,
  key: string,
  o: TaskListOptions,
  query: Pick<ListQuery, 'filters'>,
  q?: string,
) {
  return selectListValues({
    columns: taskListColumns(o.t),
    key,
    scope: listScope(query, o),
    from: taskListFrom(tx, o),
    q,
  });
}

/** Задачи для выгрузки в Excel: все под поиском и фильтрами вкладки. */
export function exportTasks(tx: Tx, query: ListQuery, keys: readonly string[], o: TaskListOptions) {
  return selectListExport({
    query,
    columns: taskListColumns(o.t),
    keys,
    natural: TASK_NATURAL,
    scope: listScope(query, o),
    from: taskListFrom(tx, o),
  });
}

/**
 * Счётчики вкладок (прототип `taskTabs`): «Мои» — мои открытые, «Поставленные мной» — поставленные мной
 * открытые, «Просроченные» — просроченные среди видимых.
 */
export async function taskTabCounts(
  tx: Tx,
  viewer: TaskViewer,
  o: TaskSourceOptions,
): Promise<{ mine: number; byme: number; overdue: number; acting: number }> {
  const visible = listVisibility(viewer) ?? sql`true`;
  const mine = mineSql(TL.executorId, viewer.employeeId);
  const [row] = await fromTaskList(
    tx,
    {
      mine: sql<number>`count(*) filter (where ${mine} and ${TL.open})::int`,
      byme: sql<number>`count(*) filter (where ${TL.authorId} = ${viewer.employeeId} and ${TL.open})::int`,
      overdue: sql<number>`count(*) filter (where ${TL.overdue} and ${visible})::int`,
      acting: sql<number>`count(*) filter (where ${TL.open} and ${actingId(TL.executorId)} is not null)::int`,
    },
    o,
  ).where(or(sql`${visible}`, sql`${TL.authorId} = ${viewer.employeeId}`, mine));
  const n = (v: unknown) => Number(v ?? 0);
  return {
    mine: n(row?.mine),
    byme: n(row?.byme),
    overdue: n(row?.overdue),
    acting: n(row?.acting),
  };
}

/**
 * В организации ещё нет ни одной задачи (прототип ui/empty.js, `firstEmpty`): список показывает «Задач
 * пока нет. Поставьте первую».
 */
export async function tasksOrgEmpty(tx: Tx, o: TaskSourceOptions): Promise<boolean> {
  const [row] = await fromTaskList(tx, { id: TL.id }, o).limit(1);
  return !row;
}

/**
 * Плашка «На подтверждении» (прототип `renderTasks`): ждущие подтверждения среди видимых и сколько из
 * них сотрудник может подтвердить (не свои; постановщик или право «Подтверждать задачи»).
 */
export async function taskPendingStats(
  tx: Tx,
  viewer: TaskViewer,
): Promise<{ pending: number; canConfirm: number }> {
  const mayConfirm = viewer.canConfirm
    ? sql`not ${mineSql(tasks.executorEmployeeId, viewer.employeeId)}`
    : sql`not ${mineSql(tasks.executorEmployeeId, viewer.employeeId)} and ${tasks.authorEmployeeId} = ${viewer.employeeId}`;
  const [row] = await tx
    .select({
      pending: sql<number>`count(*)::int`,
      canConfirm: sql<number>`count(*) filter (where ${mayConfirm})::int`,
    })
    .from(tasks)
    .where(and(eq(tasks.status, 'on_confirm'), taskVisibility(viewer)));
  return { pending: row?.pending ?? 0, canConfirm: row?.canConfirm ?? 0 };
}

/** Карточка задачи: строка списка, описание, причины, подтверждение. */
export interface TaskRecord extends TaskRow {
  description: string;
  executorFullName: string;
  executorActive: boolean;
  categoryActive: boolean;
  failReason: string;
  reworkReason: string;
  reworkBy: { id: string; shortName: string } | null;
  confirmedByFullName: string | null;
  confirmedAt: Date | null;
  confirmNote: string;
}

/**
 * Задача, если сотрудник её видит (`where` — видимость и доступ через контрагента); null — нет такой в
 * организации или она не видна.
 */
export async function getTask(
  tx: Tx,
  id: string,
  where: SQL | undefined,
): Promise<TaskRecord | null> {
  if (!UUID_RE.test(id)) return null;
  const [row] = await fromTasks(tx, {
    ...rowFields(),
    description: tasks.description,
    executorFullName: executor.fullName,
    executorActive: executor.active,
    categoryActive: taskCategories.active,
    failReason: tasks.failReason,
    reworkReason: tasks.reworkReason,
    reworkById: tasks.reworkByEmployeeId,
    reworkByName: reworker.shortName,
    confirmedByFullName: confirmer.fullName,
    confirmedAt: tasks.confirmedAt,
    confirmNote: tasks.confirmNote,
  })
    .leftJoin(reworker, eq(reworker.id, tasks.reworkByEmployeeId))
    .where(and(eq(tasks.id, id), where));
  if (!row) return null;
  const r = row as RowData & Record<string, unknown>;
  const reworkById = r.reworkById as string | null;
  return {
    ...toRow(r),
    description: r.description as string,
    executorFullName: r.executorFullName as string,
    executorActive: r.executorActive as boolean,
    categoryActive: r.categoryActive as boolean,
    failReason: r.failReason as string,
    reworkReason: r.reworkReason as string,
    reworkBy: reworkById
      ? { id: reworkById, shortName: (r.reworkByName as string | null) ?? '' }
      : null,
    confirmedByFullName: (r.confirmedByFullName as string | null) ?? null,
    confirmedAt: (r.confirmedAt as Date | null) ?? null,
    confirmNote: r.confirmNote as string,
  };
}

/**
 * Доступ к задаче через контрагента (вкладка «Задачи» карточки контрагента показывает все его задачи):
 * задача по контрагенту, который виден в области `scope` (`contractorScope`). Условие ссылается на
 * присоединённого контрагента — только для `getTask` и `contractorTasks`.
 */
/**
 * Видит ли сотрудник хоть одну задачу серии (область задач `where`, как у карточки): серию с
 * её строкой «Повтор», «Все задачи серии» и действиями находят так же, как её задачи (блок 4).
 */
export async function seriesTaskVisible(
  tx: Tx,
  seriesId: string,
  where: SQL | undefined,
): Promise<boolean> {
  const [row] = await fromTasks(tx, { id: tasks.id })
    .where(and(eq(tasks.seriesId, seriesId), where))
    .limit(1);
  return Boolean(row);
}

/** Задачи серии, которые сотрудник может открыть (`where` — область задач), — для «Все задачи серии». */
export async function seriesVisibleTaskIds(
  tx: Tx,
  seriesId: string,
  where: SQL | undefined,
): Promise<Set<string>> {
  const rows = await fromTasks(tx, { id: tasks.id }).where(
    and(eq(tasks.seriesId, seriesId), where),
  );
  return new Set(rows.map((r) => r.id as string));
}

export function taskContractorAccess(scope: SQL | undefined): SQL {
  return and(isNotNull(tasks.contractorId), scope)!;
}

/** Что нужно для решения о действии: строка задачи, заблокированная до конца транзакции. */
export interface TaskLock {
  id: string;
  status: TaskStatus;
  confirm: boolean;
  needFile: boolean;
  executorEmployeeId: string;
  authorEmployeeId: string;
  contractorId: string | null;
  projectId: string | null;
  dueDate: IsoDate;
  version: number;
}

export async function lockTask(tx: Tx, id: string): Promise<TaskLock | null> {
  if (!UUID_RE.test(id)) return null;
  const [row] = await tx
    .select({
      id: tasks.id,
      status: tasks.status,
      confirm: tasks.confirm,
      needFile: tasks.needFile,
      executorEmployeeId: tasks.executorEmployeeId,
      authorEmployeeId: tasks.authorEmployeeId,
      contractorId: tasks.contractorId,
      projectId: tasks.projectId,
      dueDate: tasks.dueDate,
      version: tasks.version,
    })
    .from(tasks)
    .where(eq(tasks.id, id))
    .for('update');
  return (row as TaskLock | undefined) ?? null;
}

/** Поля задачи, которые задаёт форма. */
export interface TaskFields {
  title: string;
  description: string;
  categoryCode: string;
  contractorId: string | null;
  /** Проект контрагента задачи (задача 2.26); у общей задачи — null. */
  projectId: string | null;
  executorEmployeeId: string;
  term: TaskTerm;
  dueDate: IsoDate;
  needFile: boolean;
  confirm: boolean;
}

/**
 * Поставить задачу: постановщик — сотрудник текущего пользователя (`authorEmployeeId`, проверяет и
 * база), статус «К выполнению»; в истории — «создана», в «Истории статусов» — первая запись.
 */
export async function createTask(
  tx: Tx,
  fields: TaskFields,
  authorEmployeeId: string,
): Promise<string> {
  await assertMonthOpen(tx, { section: 'task', dates: [fields.dueDate] });
  const [row] = await tx
    .insert(tasks)
    .values({
      ...fields,
      orgId: sql`app.current_org_id()`,
      authorEmployeeId,
      status: 'todo',
      createdBy: sql`app.current_user_id()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .returning({ id: tasks.id });
  const id = row!.id;
  await writeHistory(tx, {
    entity: 'task',
    entityId: id,
    action: 'create',
    contractorId: fields.contractorId,
    changes: [{ field: 'title', to: fields.title }],
  });
  await writeStatusChange(tx, { scale: 'task', entityId: id, from: null, to: 'todo' });
  return id;
}

/** Срок задачи (и новый срок) — не в закрытом месяце «Учёта» (прототип `mcTask`). */
async function assertTaskOpen(tx: Tx, id: string, next?: IsoDate): Promise<void> {
  const lock = await monthLock(tx);
  if (lock.none) return;
  const [t] = await tx.select({ dueDate: tasks.dueDate }).from(tasks).where(eq(tasks.id, id));
  lock.assert('task', t?.dueDate, next);
}

/** Смена статуса вместе с правкой: что меняется у задачи и запись «Истории статусов». */
export interface TaskStatusChange {
  from: TaskStatus;
  to: TaskStatus;
  reason?: string | null;
  rollback?: boolean;
  fileId?: string | null;
  /** Сменила система (месяц контрагента без обслуживания); пусто — человек. */
  cause?: StatusCause | null;
}

/**
 * «Изменить» (прототип `taskDlg`): поля формы с историей «было → стало» и проверкой версии; если снят
 * «Требуется подтверждение» у ждущей подтверждения или возвращённой на доработку, статус меняется в той
 * же транзакции (`status`).
 */
export async function updateTask(
  tx: Tx,
  id: string,
  version: number,
  fields: TaskFields,
  status: TaskStatusChange | null,
  contractorBefore: string | null,
): Promise<void> {
  await assertTaskOpen(tx, id, fields.dueDate);
  await updateWithHistory(tx, {
    table: tasks,
    entity: 'task',
    id,
    version,
    patch: { ...fields, ...(status ? { status: status.to } : {}) },
    contractorId: fields.contractorId ?? contractorBefore,
  });
  // Файлы задачи — за её контрагентом (область «Свои» в Файловом менеджере).
  if (fields.contractorId !== contractorBefore) {
    await moveSourceFiles(tx, 'task', id, fields.contractorId);
  }
  if (status) await writeStatusChange(tx, { scale: 'task', entityId: id, ...status });
}

/** Поля, которые меняет действие со статусом (выполнение, подтверждение, причины, откат). */
export type TaskStatusPatch = Partial<
  Pick<
    typeof tasks.$inferInsert,
    | 'doneAt'
    | 'failReason'
    | 'reworkReason'
    | 'reworkByEmployeeId'
    | 'confirmedByEmployeeId'
    | 'confirmedAt'
    | 'confirmNote'
  >
>;

/**
 * Действие со статусом (взять в работу, выполнена, не выполнена, подтвердить, на доработку, отменить,
 * откат): статус и поля действия, версия +1, запись «Истории статусов». Строка уже заблокирована
 * (`lockTask`), можно ли действие — решил вызывающий по правилам @buhuchet/domain.
 */
export async function changeTaskStatus(
  tx: Tx,
  id: string,
  change: TaskStatusChange,
  patch: TaskStatusPatch = {},
): Promise<void> {
  await assertTaskOpen(tx, id);
  await tx
    .update(tasks)
    .set({
      ...patch,
      status: change.to,
      version: sql`${tasks.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(and(eq(tasks.id, id), eq(tasks.status, change.from)));
  await writeStatusChange(tx, { scale: 'task', entityId: id, ...change });
}

/** Статусы, которые месяц без обслуживания не трогает (прототип v202 `FEE_CLOSED`). */
const OFF_MONTH_KEPT: readonly TaskStatus[] = ['done', 'confirmed', 'cancelled'];

/**
 * Месяц контрагента «Без обслуживания» (доработки 10.12.2026, блок 3, пункт 1; прототип v202 `feeOffTasks`,
 * `feeOffApply`): открытые задачи регулярных повторов этого контрагента со сроком в отмеченных месяцах
 * (прототип `ym(t.date)`) — «Отменена» системой (`cause` `service`, как «Не требуется» отчётов) с причиной
 * `reason(<месяц>)`; при снятии отметки они не восстанавливаются. Сколько отменено.
 */
export async function cancelOffMonthTasks(
  tx: Tx,
  contractorId: string,
  months: readonly YearMonth[],
  reason: (month: YearMonth) => string,
): Promise<number> {
  if (months.length === 0) return 0;
  const rows = await tx
    .select({ id: tasks.id, status: tasks.status, dueDate: tasks.dueDate })
    .from(tasks)
    .where(
      and(
        eq(tasks.contractorId, contractorId),
        isNotNull(tasks.seriesId),
        notInArray(tasks.status, [...OFF_MONTH_KEPT]),
        inArray(sql`to_char(${tasks.dueDate}, 'YYYY-MM')`, [...months]),
        (await monthLock(tx)).openSql('task', tasks.dueDate),
      ),
    )
    .orderBy(asc(tasks.dueDate), asc(tasks.id))
    .for('update');
  for (const r of rows) {
    await changeTaskStatus(tx, r.id, {
      from: r.status as TaskStatus,
      to: 'cancelled',
      reason: reason(r.dueDate.slice(0, 7)),
      cause: 'service',
    });
  }
  return rows.length;
}

export interface TaskComment {
  id: string;
  author: string | null;
  text: string;
  at: Date;
  via: ChangeVia | null;
}

/** Открытые задачи с таким названием (без регистра) среди доступных: ИИ назвал задачу словами. */
export async function findTasksByTitle(
  tx: Tx,
  title: string,
  where: SQL | undefined,
): Promise<{ id: string; title: string }[]> {
  const rows = await fromTasks(tx, { id: tasks.id, title: tasks.title })
    .where(and(sql`lower(btrim(${tasks.title})) = lower(btrim(${title}))`, OPEN_SQL, where))
    .orderBy(asc(tasks.id))
    .limit(2);
  return rows.map((r) => ({ id: r.id as string, title: r.title as string }));
}

/** Комментарии задачи по порядку (прототип: `t.comments`). */
export async function listTaskComments(tx: Tx, taskId: string): Promise<TaskComment[]> {
  const who = alias(employees, 'comment_author');
  const rows = await tx
    .select({
      id: taskComments.id,
      userId: taskComments.authorUserId,
      name: who.shortName,
      text: taskComments.text,
      at: taskComments.createdAt,
      via: taskComments.via,
    })
    .from(taskComments)
    .leftJoin(who, eq(who.userId, taskComments.authorUserId))
    .where(eq(taskComments.taskId, taskId))
    .orderBy(asc(taskComments.createdAt), asc(taskComments.id));
  return rows.map((r) => ({
    id: r.id,
    author: auditActorName(r.userId, r.name),
    text: r.text,
    at: r.at,
    via: changeVia(r.via),
  }));
}

/** Написать комментарий от своего имени (автор и время ставит база). */
export async function addTaskComment(tx: Tx, taskId: string, text: string): Promise<void> {
  await tx.insert(taskComments).values({ orgId: sql`app.current_org_id()`, taskId, text });
}

/** Сколько задач в карточке контрагента (прототип: последние 40, остальные — в модуле «Задачи»). */
export const CONTRACTOR_TASKS_SHOWN = 40;

/**
 * Вкладка «Задачи» карточки контрагента (ТЗ: «Задач: N · открытых M», последние 40; прототип
 * modules/contractor-card.js): задачи контрагента, сначала с поздним сроком; отчётов здесь нет (решение
 * заказчика 17.11.2026).
 */
export async function contractorTasks(
  tx: Tx,
  contractorId: string,
  o: TaskSourceOptions,
): Promise<{ total: number; open: number; items: TaskListRow[] }> {
  const where = sql`${TL.contractorId} = ${contractorId}`;
  const [counts] = await fromTaskList(
    tx,
    {
      total: sql<number>`count(*)::int`,
      open: sql<number>`count(*) filter (where ${TL.open})::int`,
    },
    o,
  ).where(where);
  const rows = await fromTaskList(tx, listFields(), o)
    .where(where)
    .orderBy(desc(TL.dueDate), desc(TL.createdAt), desc(TL.id))
    .limit(CONTRACTOR_TASKS_SHOWN);
  return {
    total: Number(counts?.total ?? 0),
    open: Number(counts?.open ?? 0),
    items: rows.map((r) => toListRow(r as ListRowData)),
  };
}

/** Загруженные файлы задачи — для «Файл» в карточке и проверки «Требуется файл». */
export async function taskReadyFiles(
  tx: Tx,
  taskId: string,
): Promise<{ id: string; name: string }[]> {
  return tx
    .select({ id: files.id, name: files.name })
    .from(files)
    .where(and(eq(files.sourceKind, 'task'), eq(files.sourceId, taskId), eq(files.state, 'ready')))
    .orderBy(asc(files.createdAt), asc(files.id));
}

/** Категория задачи: есть ли и действует ли; null — нет такой. */
export async function taskCategoryActive(tx: Tx, code: string): Promise<boolean | null> {
  const [row] = await tx
    .select({ active: taskCategories.active })
    .from(taskCategories)
    .where(eq(taskCategories.code, code));
  return row ? row.active : null;
}

/**
 * Контрагент для формы задачи: виден ли в области `scope` (`contractorScope`), в архиве ли и кто
 * ответственный (исполнитель по умолчанию); null — нет такого или он вне области.
 */
export async function taskContractorOf(
  tx: Tx,
  id: string,
  scope: SQL | undefined,
): Promise<{ id: string; archived: boolean; responsibleEmployeeId: string | null } | null> {
  if (!UUID_RE.test(id)) return null;
  const [row] = await tx
    .select({
      id: contractors.id,
      status: contractors.serviceStatus,
      responsibleEmployeeId: contractors.responsibleEmployeeId,
    })
    .from(contractors)
    .where(and(eq(contractors.id, id), scope));
  return row
    ? {
        id: row.id,
        archived: row.status === 'archived',
        responsibleEmployeeId: row.responsibleEmployeeId,
      }
    : null;
}

/**
 * Учётная политика для задач: включён ли модуль «Задачи», «Файлы в карточках», значение «Требуется
 * подтверждение» для новых задач («Задачи требуют подтверждения»). Записи нет — всё выключено. Без
 * `orgId` — организация из контекста.
 */
export async function taskOrgSettings(
  tx: Tx,
  orgId?: string,
): Promise<{ tasks: boolean; files: boolean; confirmDefault: boolean }> {
  const [row] = await tx
    .select({
      features: orgSettings.features,
      taskConfirm: orgSettings.taskConfirm,
    })
    .from(orgSettings)
    .where(eq(orgSettings.orgId, orgId ?? sql`app.current_org_id()`));
  const features = (row?.features ?? {}) as Record<string, boolean>;
  return {
    tasks: features.tasks === true,
    files: features.files === true,
    confirmDefault: row?.taskConfirm ?? true,
  };
}

/** Сколько контрагентов предлагает поле «Контрагент» формы задачи (как «Все записи» списка). */
export const TASK_FORM_CONTRACTORS_MAX = 5000;

/**
 * Значения для формы задачи (прототип `taskDlg`): действующие исполнители организации и контрагенты в
 * области (`scope`) без архивных (прототип `visCps`) с ответственным — исполнителем по умолчанию.
 */
export async function taskFormOptions(
  tx: Tx,
  scope: SQL | undefined,
): Promise<{
  executors: { id: string; shortName: string }[];
  contractors: { id: string; name: string; inn: string; responsibleEmployeeId: string | null }[];
}> {
  const [executors, cps] = await Promise.all([
    tx
      .select({ id: employees.id, shortName: employees.shortName })
      .from(employees)
      .where(eq(employees.active, true))
      .orderBy(sql`${employees.shortName} collate app.ru_natural`, employees.id),
    tx
      .select({
        id: contractors.id,
        name: contractors.name,
        inn: contractors.inn,
        responsibleEmployeeId: contractors.responsibleEmployeeId,
      })
      .from(contractors)
      .where(and(sql`${contractors.serviceStatus} <> 'archived'`, scope))
      .orderBy(sql`${contractors.name} collate app.ru_natural`, contractors.id)
      .limit(TASK_FORM_CONTRACTORS_MAX),
  ]);
  return { executors, contractors: cps };
}

/** Действующие сотрудники по имени — столбцы доски задач «Столбцы: Исполнитель» (прототип `taskKanban`). */
export async function taskBoardExecutors(tx: Tx): Promise<{ id: string; shortName: string }[]> {
  return tx
    .select({ id: employees.id, shortName: employees.shortName })
    .from(employees)
    .where(eq(employees.active, true))
    .orderBy(sql`${employees.shortName} collate app.ru_natural`, employees.id);
}

/** Сотрудник текущего пользователя: исполнитель и постановщик задач — сотрудники. */
export async function currentEmployeeId(tx: Tx): Promise<string | null> {
  const [row] = await tx
    .select({ id: employees.id })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(eq(users.id, sql`app.current_user_id()`));
  return row?.id ?? null;
}

/**
 * Передача контрагентов (прототип `transferCp`): открытые задачи по этим контрагентам у прежнего
 * ответственного переходят к новому, у каждой — запись истории.
 */
export async function moveContractorTasks(
  tx: Tx,
  moves: readonly { contractorId: string; from: string | null }[],
  to: string,
): Promise<number> {
  const changes: { id: string; contractorId: string; from: string }[] = [];
  for (const m of moves) {
    if (!m.from || m.from === to) continue;
    const rows = await tx
      .update(tasks)
      .set({
        executorEmployeeId: to,
        version: sql`${tasks.version} + 1`,
        updatedAt: sql`now()`,
        updatedBy: sql`app.current_user_id()`,
      })
      .where(
        and(eq(tasks.contractorId, m.contractorId), eq(tasks.executorEmployeeId, m.from), OPEN_SQL),
      )
      .returning({ id: tasks.id });
    for (const r of rows) changes.push({ id: r.id, contractorId: m.contractorId, from: m.from });
  }
  // Серии по этим контрагентам — вместе с открытыми задачами (доработки 28.11.2026, блок 3, пункт 6).
  await moveContractorSeries(tx, moves, to);
  await writeHistory(
    tx,
    ...changes.map((c) => ({
      entity: 'task' as const,
      entityId: c.id,
      action: 'update' as const,
      contractorId: c.contractorId,
      changes: [{ field: 'executorEmployeeId', from: c.from, to }] as HistoryChange[],
    })),
  );
  return changes.length;
}

/** Открытые задачи сотрудника по его контрагентам — «Что перейдёт» при передаче дел. */
export async function openTasksOfContractors(
  tx: Tx,
  contractorIds: readonly string[],
  executorEmployeeId: string,
): Promise<number> {
  if (contractorIds.length === 0) return 0;
  const [row] = await tx
    .select({ n: count() })
    .from(tasks)
    .where(
      and(
        inArray(tasks.contractorId, [...contractorIds]),
        eq(tasks.executorEmployeeId, executorEmployeeId),
        OPEN_SQL,
      ),
    );
  return Number(row?.n ?? 0);
}

/**
 * Все открытые задачи сотрудника — без контрагента и по чужим контрагентам тоже — и все его серии, кроме
 * завершённых, переходят к другому (смена владельца организации, В3; прототип `ownerChange`).
 */
export async function moveEmployeeTasks(tx: Tx, from: string, to: string): Promise<void> {
  if (from === to) return;
  const rows = await tx
    .update(tasks)
    .set({
      executorEmployeeId: to,
      version: sql`${tasks.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(and(eq(tasks.executorEmployeeId, from), OPEN_SQL))
    .returning({ id: tasks.id, contractorId: tasks.contractorId });
  await writeHistory(
    tx,
    ...rows.map((r) => ({
      entity: 'task' as const,
      entityId: r.id,
      action: 'update' as const,
      contractorId: r.contractorId,
      changes: [
        { field: 'executorEmployeeId', from, to },
        { field: 'handover', to: true },
      ] as HistoryChange[],
    })),
  );
  await moveEmployeeSeries(tx, from, to);
}

/** Открытые задачи сотрудника (плашка «Открытых задач» в карточке сотрудника). */
export async function openTasksOf(tx: Tx, executorEmployeeId: string): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(tasks)
    .where(and(eq(tasks.executorEmployeeId, executorEmployeeId), OPEN_SQL));
  return Number(row?.n ?? 0);
}

/** Запись истории задачи: номера сотрудников, контрагента и код категории — названиями. */
export interface TaskHistoryItem {
  at: Date;
  actor: string | null;
  /** `telegram` — сделано в чате бота («через Telegram»); пусто — на сайте. */
  via: ChangeVia | null;
  action: string;
  changes: HistoryChange[];
}

/** Поля-ссылки задачи: в истории — номер или код, на экране — название. */
const REF_FIELDS = ['executorEmployeeId', 'contractorId', 'categoryCode', 'projectId'] as const;

/** История задачи («Создана», «было → стало», файлы), сначала новые. */
export async function taskHistory(tx: Tx, taskId: string): Promise<TaskHistoryItem[]> {
  const actor = alias(employees, 'history_actor');
  const rows = await tx
    .select({
      at: auditLog.at,
      actorUserId: auditLog.actorUserId,
      actorName: actor.shortName,
      via: auditLog.via,
      action: auditLog.action,
      changes: auditLog.changes,
    })
    .from(auditLog)
    .leftJoin(actor, eq(actor.userId, auditLog.actorUserId))
    .where(and(eq(auditLog.entity, 'task'), eq(auditLog.entityId, taskId)))
    .orderBy(desc(auditLog.at), desc(auditLog.id));
  const ids = {
    executorEmployeeId: new Set<string>(),
    contractorId: new Set<string>(),
    categoryCode: new Set<string>(),
    projectId: new Set<string>(),
  };
  for (const r of rows)
    for (const c of (r.changes ?? []) as HistoryChange[])
      if ((REF_FIELDS as readonly string[]).includes(c.field))
        for (const v of [c.from, c.to])
          if (typeof v === 'string') ids[c.field as (typeof REF_FIELDS)[number]].add(v);
  const [people, cps, cats, projs] = await Promise.all([
    ids.executorEmployeeId.size
      ? tx
          .select({ id: employees.id, name: employees.shortName })
          .from(employees)
          .where(inArray(employees.id, [...ids.executorEmployeeId]))
      : [],
    ids.contractorId.size
      ? tx
          .select({ id: contractors.id, name: contractors.name })
          .from(contractors)
          .where(inArray(contractors.id, [...ids.contractorId]))
      : [],
    ids.categoryCode.size
      ? tx
          .select({ id: taskCategories.code, name: taskCategories.name })
          .from(taskCategories)
          .where(inArray(taskCategories.code, [...ids.categoryCode]))
      : [],
    ids.projectId.size
      ? tx
          .select({ id: projects.id, name: projects.name })
          .from(projects)
          .where(inArray(projects.id, [...ids.projectId]))
      : [],
  ]);
  const names: Record<(typeof REF_FIELDS)[number], Map<string, string>> = {
    executorEmployeeId: new Map(people.map((x) => [x.id, x.name])),
    contractorId: new Map(cps.map((x) => [x.id, x.name])),
    categoryCode: new Map(cats.map((x) => [x.id, x.name])),
    projectId: new Map(projs.map((x) => [x.id, x.name])),
  };
  const named = (field: string, v: HistoryValue | undefined): HistoryValue | undefined => {
    if (typeof v !== 'string' || !(REF_FIELDS as readonly string[]).includes(field)) return v;
    // Удалённый контрагент и т. п. — без названия, но и без номера.
    return names[field as (typeof REF_FIELDS)[number]].get(v) ?? '—';
  };
  return rows.map((r) => ({
    at: r.at,
    actor: auditActorName(r.actorUserId, r.actorName),
    via: changeVia(r.via),
    action: r.action,
    changes: ((r.changes ?? []) as HistoryChange[]).map((c) => ({
      field: c.field,
      ...(c.from !== undefined ? { from: named(c.field, c.from) } : {}),
      ...(c.to !== undefined ? { to: named(c.field, c.to) } : {}),
    })),
  }));
}
