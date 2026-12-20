import {
  auditActorName,
  FILE_LINK_SOURCE_KINDS,
  FILE_LINKABLE_FILE_KINDS,
  FILE_LIST_KIND_OF,
  FILE_MAIN_FOLDERS,
  FILE_SOURCE_KINDS,
  fileMainFolder,
  pageFileCategory,
  RecordChangedError,
  RecordNotFoundError,
  sentUploadKey,
  type FileMainFolder,
  type FileOrigin,
  type FileSourceKind,
  type ListQuery,
} from '@buhuchet/domain';
import { and, asc, eq, inArray, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../client';
import { fileFolderPathSql } from './file-folders';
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
  contractors,
  contractorSentFiles,
  employees,
  feePayments,
  fileLinks,
  files,
  indicators,
  indicatorValues,
  tasks,
  type FileState,
} from '../schema';
import { dictLiteral, textLiteral } from '../sql-text';

/** Описание файла организации. */
export interface FileRecord {
  id: string;
  sourceKind: string;
  sourceId: string | null;
  contractorId: string | null;
  name: string;
  contentType: string;
  sizeBytes: number;
  storageKey: string;
  /** Примечание к файлу (прототип v95). */
  note: string | null;
  /** У начатой загрузки-замены — файл, который она заменит (прототип v95, «Заменить файл»). */
  replacesId: string | null;
  state: FileState;
  /** Скрыт со страницы контрагента (решение заказчика 06.11.2026). */
  pageHidden: boolean;
  /** Откуда файл: `gdrive` — «С Google Диска» (доработки 08.12.2026, П4); пусто — обычная загрузка. */
  origin: FileOrigin | null;
  /** Своя папка (доработки 19.12.2026, П9); пусто — файл в основной папке по источнику. */
  folderId: string | null;
  /** Пользователь, который загрузил. */
  createdBy: string;
  /** Кто загрузил: краткое ФИО сотрудника. */
  uploadedBy: string | null;
  createdAt: Date;
  version: number;
}

/** Столбцы описания файла (`FileRecord`) — и для ссылок файла (`file-links.ts`). */
export const fileRecordColumns = {
  id: files.id,
  sourceKind: files.sourceKind,
  sourceId: files.sourceId,
  contractorId: files.contractorId,
  name: files.name,
  contentType: files.contentType,
  sizeBytes: files.sizeBytes,
  storageKey: files.storageKey,
  note: files.note,
  replacesId: files.replacesId,
  state: files.state,
  pageHidden: files.pageHidden,
  origin: files.origin,
  folderId: files.folderId,
  createdBy: files.createdBy,
  createdByName: employees.shortName,
  createdAt: files.createdAt,
  version: files.version,
};

type FileRow = Omit<FileRecord, 'uploadedBy'> & { createdByName: string | null };

export function fileRecordOf({ createdByName, ...r }: FileRow): FileRecord {
  return { ...r, uploadedBy: auditActorName(r.createdBy, createdByName) };
}

/** Начатая загрузка: запись «pending» от имени пользователя запроса (автора ставит база). */
export interface NewFile {
  id: string;
  sourceKind: string;
  sourceId: string | null;
  contractorId: string | null;
  name: string;
  contentType: string;
  sizeBytes: number;
  storageKey: string;
  /** Примечание к файлу (прототип v95: у любого прикрепляемого файла). */
  note?: string | null;
  /** Не показывать на странице контрагента (галочка окна «Загрузить файл» снята). */
  pageHidden?: boolean;
  /** Взят кнопкой «С Google Диска» (доработки 08.12.2026, П4). */
  origin?: FileOrigin | null;
  /** Загрузка-замена: файл, который она заменит. */
  replacesId?: string | null;
  /** Своя папка окна «Загрузить файл» (доработки 19.12.2026, П9). */
  folderId?: string | null;
}

export async function insertPendingFile(tx: Tx, file: NewFile): Promise<void> {
  await tx.insert(files).values(file);
}

/** Файл организации в любом состоянии; чужой организации и неверный номер — null. */
export async function getFile(tx: Tx, id: string, options: { lock?: boolean } = {}) {
  const query = tx
    .select(fileRecordColumns)
    .from(files)
    .leftJoin(employees, eq(employees.userId, files.createdBy))
    .where(eq(files.id, id));
  const [row] = options.lock ? await query.for('update', { of: files }) : await query;
  return row ? fileRecordOf(row) : null;
}

/**
 * Файлы записи в блоке «Файлы»: загруженные и не удалённые, по порядку загрузки. У «Загружен вручную»
 * (записи нет) — только общие файлы организации: файл контрагента виден в его карточке и Файловом
 * менеджере, в его области.
 */
export async function listSourceFiles(
  tx: Tx,
  sourceKind: string,
  sourceId: string | null,
): Promise<FileRecord[]> {
  const rows = await tx
    .select(fileRecordColumns)
    .from(files)
    .leftJoin(employees, eq(employees.userId, files.createdBy))
    .where(
      and(
        eq(files.state, 'ready'),
        eq(files.sourceKind, sourceKind),
        sourceId === null ? isNull(files.sourceId) : eq(files.sourceId, sourceId),
        sourceKind === 'manual' ? isNull(files.contractorId) : undefined,
      ),
    )
    .orderBy(asc(files.createdAt), asc(files.id));
  return rows.map(fileRecordOf);
}

/** Загрузка закончена: файл в хранилище проверен — он виден в записи. */
export async function markFileReady(tx: Tx, id: string): Promise<void> {
  const rows = await tx
    .update(files)
    .set({
      state: 'ready',
      version: sql`${files.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(and(eq(files.id, id), eq(files.state, 'pending')))
    .returning({ id: files.id });
  if (rows.length !== 1) throw new RecordNotFoundError('file', id);
}

/**
 * «Скрыть со страницы контрагента» и «Показать на странице контрагента» (решение заказчика 06.11.2026,
 * прототип v74 `pgFileSet`): загруженный файл получает отметку; ответ — изменилась ли она (уже такая —
 * false, как в прототипе: ни истории, ни сообщения). Нет файла — `RecordNotFoundError`.
 */
export async function setFilePageHidden(tx: Tx, id: string, hidden: boolean): Promise<boolean> {
  const current = await getFile(tx, id, { lock: true });
  if (!current || current.state !== 'ready') throw new RecordNotFoundError('file', id);
  if (current.pageHidden === hidden) return false;
  await tx
    .update(files)
    .set({
      pageHidden: hidden,
      version: sql`${files.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(eq(files.id, id));
  return true;
}

/**
 * Удалить файл с защитой от одновременной правки: отметка «deleted» с автором и временем (ссылки из
 * «Истории статусов» остаются). Устаревшая версия — `RecordChangedError`, нет файла — `RecordNotFoundError`.
 */
export async function markFileDeleted(tx: Tx, id: string, version: number): Promise<void> {
  const current = await getFile(tx, id, { lock: true });
  if (!current || current.state !== 'ready') throw new RecordNotFoundError('file', id);
  if (current.version !== version) throw new RecordChangedError('file', id, current.version);
  await tx
    .update(files)
    .set({
      state: 'deleted',
      deletedAt: sql`now()`,
      deletedBy: sql`app.current_user_id()`,
      version: sql`${files.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(and(eq(files.id, id), eq(files.version, version)));
}

/** Что сохраняет окно «Изменить файл» (прототип v95 `fileEditDlg`). */
export interface FileChange {
  name: string;
  note: string | null;
  /** Номер загрузки-замены: её ключ хранилища, размер и тип переходят к файлу. */
  replacementId?: string;
}

/**
 * «Изменить файл» с защитой от одновременной правки: название, примечание и, при замене, содержимое.
 * Номер файла при замене остаётся прежним (на него ссылаются «История статусов» и история записи):
 * к файлу переходят ключ хранилища, размер и тип загрузки-замены, её строка стирается, ставится
 * отметка «заменён: кто и когда». Ответ — ключ прежнего файла в хранилище (его удаляют после
 * фиксации) или null. Устаревшая версия — `RecordChangedError`; нет файла или загрузки-замены этого
 * файла — `RecordNotFoundError`.
 */
export async function changeFile(
  tx: Tx,
  id: string,
  version: number,
  change: FileChange,
): Promise<string | null> {
  const current = await getFile(tx, id, { lock: true });
  if (!current || current.state !== 'ready') throw new RecordNotFoundError('file', id);
  if (current.version !== version) throw new RecordChangedError('file', id, current.version);
  let content = {};
  if (change.replacementId) {
    const upload = await getFile(tx, change.replacementId, { lock: true });
    if (!upload || upload.state !== 'pending' || upload.replacesId !== id) {
      throw new RecordNotFoundError('file', change.replacementId);
    }
    // Ключ хранилища уникален: сначала стереть строку загрузки, потом отдать её ключ файлу.
    await dropPendingFile(tx, upload.id);
    content = {
      storageKey: upload.storageKey,
      sizeBytes: upload.sizeBytes,
      contentType: upload.contentType,
      replacedAt: sql`now()`,
      replacedBy: sql`app.current_user_id()`,
      // Новый файл — с компьютера («Заменить файл» без кнопки «С Google Диска»): отметки больше нет.
      origin: null,
    };
  }
  await tx
    .update(files)
    .set({
      name: change.name,
      note: change.note,
      ...content,
      version: sql`${files.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(and(eq(files.id, id), eq(files.version, version)));
  return change.replacementId ? current.storageKey : null;
}

/**
 * Файлы удаляемого контрагента — в той же транзакции, что и удаление: загруженные получают отметку
 * «удалён» с автором и временем, незаконченные загрузки стираются; файлы, которые он сам отправил, уйдут
 * из хранилища вместе с остальными. Иначе по `on delete set null` они
 * стали бы общими файлами организации, видными всем. Ответ — ключи хранилища: файлы оттуда удаляют
 * после фиксации.
 */
export async function deleteContractorFiles(tx: Tx, contractorId: string): Promise<string[]> {
  const ready = await tx
    .update(files)
    .set({
      state: 'deleted',
      deletedAt: sql`now()`,
      deletedBy: sql`app.current_user_id()`,
      version: sql`${files.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(and(eq(files.contractorId, contractorId), eq(files.state, 'ready')))
    .returning({ storageKey: files.storageKey });
  const pending = await tx
    .delete(files)
    .where(and(eq(files.contractorId, contractorId), eq(files.state, 'pending')))
    .returning({ storageKey: files.storageKey });
  // Отправленные контрагентом файлы (доработки 14.11.2026, блок 2): строки удалит каскад вместе с
  // контрагентом, их файлы в хранилище — вызывающий после фиксации; и ключ загрузки со страницы.
  const sent = await tx
    .select({ storageKey: contractorSentFiles.storageKey })
    .from(contractorSentFiles)
    .where(eq(contractorSentFiles.contractorId, contractorId));
  return [
    ...[...ready, ...pending].map((f) => f.storageKey),
    ...sent.flatMap((f) => [f.storageKey, sentUploadKey(f.storageKey)]),
  ];
}

/**
 * У записи сменился контрагент (задача): её файлы — за новым, иначе область «Свои контрагенты» в
 * Файловом менеджере смотрела бы на прежнего.
 */
export async function moveSourceFiles(
  tx: Tx,
  kind: FileSourceKind,
  sourceId: string,
  contractorId: string | null,
): Promise<void> {
  await tx
    .update(files)
    .set({
      contractorId,
      version: sql`${files.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(
      and(eq(files.sourceKind, kind), eq(files.sourceId, sourceId), ne(files.state, 'deleted')),
    );
}

/**
 * Документы «Из свидетельства и выписки» (задача 2.17), которые загрузил этот пользователь и которые
 * ещё ни к кому не прикреплены: незаконченные загрузки вида «contractor» без записи. Чужие, уже
 * прикреплённые и неизвестные номера в ответ не попадают.
 */
export async function pendingRegdocs(
  tx: Tx,
  ids: readonly string[],
  userId: string,
  options: { lock?: boolean } = {},
): Promise<FileRecord[]> {
  if (ids.length === 0) return [];
  const query = tx
    .select(fileRecordColumns)
    .from(files)
    .leftJoin(employees, eq(employees.userId, files.createdBy))
    .where(
      and(
        inArray(files.id, [...ids]),
        eq(files.state, 'pending'),
        eq(files.sourceKind, 'contractor'),
        isNull(files.sourceId),
        isNull(files.contractorId),
        eq(files.createdBy, userId),
      ),
    );
  const rows = options.lock ? await query.for('update', { of: files }) : await query;
  return rows.map(fileRecordOf);
}

/**
 * Прикрепить загруженные документы к созданному контрагенту (задача 2.17): файл становится видимым
 * («ready») на вкладке «Файлы» контрагента и в Файловом менеджере — в той же транзакции, что и
 * создание. Запись-источник у такого файла — сам контрагент (`contractor_id`): источник файла после
 * вставки роль приложения не меняет (миграция 0037), номер записи остаётся пустым.
 */
export async function attachRegdocs(
  tx: Tx,
  ids: readonly string[],
  contractorId: string,
): Promise<void> {
  if (ids.length === 0) return;
  await tx
    .update(files)
    .set({
      state: 'ready',
      contractorId,
      version: sql`${files.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(
      and(
        inArray(files.id, [...ids]),
        eq(files.state, 'pending'),
        eq(files.sourceKind, 'contractor'),
        isNull(files.contractorId),
      ),
    );
}

/** Убрать запись незаконченной загрузки (файл не дошёл или оказался больше предела). */
export async function dropPendingFile(tx: Tx, id: string): Promise<void> {
  await tx.delete(files).where(and(eq(files.id, id), eq(files.state, 'pending')));
}

/**
 * Незаконченные загрузки, начатые раньше `before`, — не больше `limit` за раз: задача по расписанию
 * удаляет их файлы из хранилища (если что-то дошло) и сами записи (`dropPendingFiles`).
 */
export function stalePendingFiles(
  tx: Tx,
  before: Date,
  limit: number,
): Promise<{ id: string; storageKey: string }[]> {
  return tx
    .select({ id: files.id, storageKey: files.storageKey })
    .from(files)
    .where(and(eq(files.state, 'pending'), lt(files.createdAt, before)))
    .orderBy(asc(files.createdAt))
    .limit(limit);
}

export async function dropPendingFiles(tx: Tx, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  await tx.delete(files).where(and(inArray(files.id, [...ids]), eq(files.state, 'pending')));
}

/* ───────────── Файловый менеджер (задача 2.29) ───────────── */

/*
 * Список всех файлов организации (ТЗ «Файловый менеджер»; прототип modules/files.js — `allFiles`,
 * `renderFiles`): загруженные файлы всех видов источника, которые видит сотрудник. Видимость складывается
 * из области группы «Файловый менеджер» по контрагенту файла (`files.contractor_id`; общий файл виден
 * всем с правом просмотра) и видимости записи-источника в её модуле — условие даёт источник
 * (`FileListPart`). Поиск, фильтры, сортировка, группы и выгрузка — общим механизмом списков.
 */

/** Файлы одного вида источника в списке: какие из них видны и что написать в «Источнике». */
export interface FileListPart {
  /** Условие над `files`: запись-источник видна сотруднику; undefined — видны все файлы вида. */
  visible: SQL | undefined;
  /** Источник, как на экране, — без параметров запроса (по нему группируют). */
  source: SQL;
  /** Чем ещё найти запись для «Перейти к источнику» (месяц значения показателя); нет — null. */
  ref?: SQL;
}

/** Виды источника, которые видит сотрудник; вида нет — его файлов не видно. */
export type FileListParts = Readonly<Partial<Record<FileSourceKind, FileListPart>>>;

/** «Загружен вручную»: файл без записи, виден по одной области группы «Файловый менеджер». */
export function manualFilesPart(t: ListTexts): FileListPart {
  return { visible: undefined, source: sql`${dictLiteral(t('files.kind.manual'))}::text` };
}

/**
 * Документы заявки на подключение (доработки 14.11.2026, блок 1): выписка и свидетельства, переданные
 * организации при «Одобрить», — общие файлы организации без контрагента.
 */
export function leadFilesPart(t: ListTexts): FileListPart {
  return { visible: undefined, source: sql`${dictLiteral(t('files.kind.lead'))}::text` };
}

/**
 * Файлы контрагента (задача 2.17): свидетельство и выписка, по которым он создан «Из свидетельства и
 * выписки», — видны по одной области группы «Файловый менеджер» (прототип `allFiles`: вид «Контрагент»,
 * источник «Из свидетельства и выписки»).
 */
export function contractorFilesPart(t: ListTexts): FileListPart {
  return { visible: undefined, source: sql`${dictLiteral(t('files.src.regdocs'))}::text` };
}

/**
 * Файлы, принятые от контрагента (доработки 14.11.2026, блок 2; прототип v112 `allFiles`: вид
 * «Контрагент», источник «От контрагента»): видны в области контрагента, как загруженные вручную.
 */
export function sentFilesPart(t: ListTexts): FileListPart {
  return { visible: undefined, source: sql`${dictLiteral(t('files.src.sent'))}::text` };
}

/**
 * Файлы задач: видна задача (`access` — условие видимости задачи над `tasks` и присоединённым
 * контрагентом задачи, как у `getTask`); источник — название задачи (прототип: `t.title`).
 */
export function taskFilesPart(access: SQL | undefined): FileListPart {
  return {
    visible: sql`exists (select 1 from ${tasks} left join ${contractors} on ${contractors.id} = ${tasks.contractorId} where ${tasks.id} = ${files.sourceId} and ${access ?? sql`true`})`,
    source: sql`(select ${tasks.title} from ${tasks} where ${tasks.id} = ${files.sourceId})`,
  };
}

/**
 * Файлы значений показателей: значение контрагента в области `scope` группы «Показатели контрагентов»
 * (`contractorScope`); источник — «Показатель «Выручка» · 09.2026», для перехода — месяц значения.
 */
export function indicatorFilesPart(scope: SQL | undefined, t: ListTexts): FileListPart {
  const month = sql`(substr(${indicatorValues.month}, 6, 2) || '.' || substr(${indicatorValues.month}, 1, 4))`;
  const label = sql`replace(replace(${dictLiteral(t('files.src.indicator'))}::text, '{name}', ${indicators.name}), '{month}', ${month})`;
  return {
    visible: sql`exists (select 1 from ${indicatorValues} join ${contractors} on ${contractors.id} = ${indicatorValues.contractorId} where ${indicatorValues.id} = ${files.sourceId} and ${scope ?? sql`true`})`,
    source: sql`(select ${label} from ${indicatorValues} join ${indicators} on ${indicators.id} = ${indicatorValues.indicatorId} where ${indicatorValues.id} = ${files.sourceId})`,
    ref: sql`(select ${indicatorValues.month} from ${indicatorValues} where ${indicatorValues.id} = ${files.sourceId})`,
  };
}

/** Кто смотрит список: область группы «Файловый менеджер» и видимые виды источника. */
export interface FileListOptions {
  t: ListTexts;
  /** Область «Свои контрагенты» (`contractorScope`) над присоединённым контрагентом файла. */
  scope: SQL | undefined;
  parts: FileListParts;
  /**
   * Каких файлов не показывать (доработки 16.11.2026, блок 2): прикреплённых к оплате за обслуживание,
   * которую сотрудник не видит (`feeLinkedHidden`), — условие над `files` и контрагентом файла.
   */
  hidden?: SQL;
}

const uploader = employees;

/**
 * Вид источника в списке, плашках и фильтре (`FILE_LIST_KIND_OF`): файлы оплат разовой услуги — вид
 * «Разовая услуга».
 */
const LIST_KIND_SQL = `(case "files"."source_kind" ${Object.entries(FILE_LIST_KIND_OF)
  .map(([k, v]) => `when '${k}' then '${v}'`)
  .join(' ')} else "files"."source_kind" end)`;
const LIST_KIND = sql.raw(LIST_KIND_SQL);

/** Виды источника по порядку модулей ТЗ — для сортировки «Откуда». */
const KIND_ORDER = sql.raw(
  `case ${LIST_KIND_SQL} ${FILE_SOURCE_KINDS.map((k, i) => `when '${k}' then ${i}`).join(' ')} else ${FILE_SOURCE_KINDS.length} end`,
);

/** Выражение по виду источника: `case files.source_kind when … then … end`. */
function byKind(parts: FileListParts, pick: (part: FileListPart) => SQL | undefined): SQL {
  const cases = Object.entries(parts).flatMap(([kind, part]) => {
    const value = pick(part);
    return value ? [sql`when ${textLiteral(kind)} then ${value}`] : [];
  });
  return cases.length
    ? sql`(case ${files.sourceKind} ${sql.join(cases, sql` `)} end)`
    : sql`null::text`;
}

/**
 * Записи, к которым файл контрагента прикреплён ссылкой (доработки 16.11.2026, блок 2; прототип v124:
 * «Источник» — «От контрагента · Поступление …», фильтр «Источник» находит файл по обеим ссылкам), —
 * для поиска, фильтра и выгрузки столбца «Источник»: подпись записи — как у файлов самой записи
 * (`source` её вида), только записи, которые сотрудник видит (`visible` вида: отменённых поступлений и
 * записей вне области нет). Подзапрос подменяет `files` строкой ссылки (`source_id`), поэтому условия и
 * подписи видов работают над записью ссылки. Оплата за обслуживание — по дате («Оплата за обслуживание
 * от …»): файл с такой ссылкой и так виден только тому, кто видит плату (`feeLinkedHidden`).
 */
function linkedSourcesText(parts: FileListParts, t: ListTexts): SQL {
  const cases = Object.entries(parts).flatMap(([kind, part]) =>
    (FILE_LINK_SOURCE_KINDS as readonly string[]).includes(kind)
      ? [
          sql`when ${textLiteral(kind)} then (case when ${part.visible ?? sql`true`} then ${part.source} end)`,
        ]
      : [],
  );
  // Вид «Оплата за обслуживание» есть в частях (сотрудник видит плату, доработки 20.11.2026, пакет 2,
  // блок 5, пункт 1) — подпись и видимость из части; нет — файл с такой ссылкой и так скрыт.
  const fee = parts.fee_payment
    ? sql``
    : sql`when 'fee_payment' then (select replace(${dictLiteral(t('files.link.nm.fee_payment'))}::text, '{date}', to_char(${feePayments.paidOn}, 'DD.MM.YYYY')) from ${feePayments} where ${feePayments.id} = ${files.sourceId} and ${feePayments.deletedAt} is null)`;
  return sql`(select string_agg(lt.label, ' · ' order by lt.created_at, lt.label) from (select ${fileLinks.sourceKind} as kind, ${fileLinks.sourceId} as source_id, ${fileLinks.createdAt} as created_at from ${fileLinks} where ${fileLinks.fileId} = ${files.id}) lk cross join lateral (select lk.source_id) as "files"(source_id) cross join lateral (select lk.created_at, (case lk.kind ${sql.join(cases, sql` `)} ${fee} end) as label) lt where lt.label is not null)`;
}

/** Расширение прописными, как `fext` прототипа (`fileExtension`); нет расширения — null. */
const EXT = sql`(case when ${files.name} ~ '^.+\.[^.]+$' then upper(substring(${files.name} from '\.([^.]+)$')) end)`;

/** «37 КБ», «1,2 МБ» — как `fileSizeParts`. */
function sizeText(t: ListTexts): SQL {
  const kb = sql`replace(${t('files.size.kb')}::text, '{n}', round(${files.sizeBytes} / 1024.0)::text)`;
  const mb = sql`replace(${t('files.size.mb')}::text, '{n}', replace(round(${files.sizeBytes} / 1048576.0, 1)::text, '.', ','))`;
  return sql`case when ${files.sizeBytes} < 1048576 then ${kb} else ${mb} end`;
}

const UPLOADED_BY = auditActorValue(files.createdBy, uploader.shortName);

/**
 * Показ на странице контрагента: «yes», «hidden» или «none» — файл на страницу не попадает
 * (`pageFileApplies` из @buhuchet/domain: не файл контрагента, задача, списание, показатель). Без
 * параметров запроса — значение фильтра группируют `group by`; виды — постоянные из кода.
 */
const PAGE_KINDS_SQL = FILE_SOURCE_KINDS.filter((k) => pageFileCategory(k) !== null)
  .map((k) => {
    // Страховка: в текст запроса попадают только имена видов из кода.
    if (!/^[a-z_]+$/.test(k)) throw new Error(`Неверный вид источника файла: ${k}`);
    return `'${k}'`;
  })
  .join(', ');
const PAGE_STATE = sql.raw(
  `(case when "files"."contractor_id" is not null and "files"."source_kind" in (${PAGE_KINDS_SQL}) then (case when "files"."page_hidden" then 'hidden' else 'yes' end) else 'none' end)`,
);

/**
 * Основная папка файла (доработки 19.12.2026, П9; `fileMainFolder` из @buhuchet/domain): по виду
 * источника, у загруженного вручную — по контрагенту. Виды и ключи — постоянные из кода.
 */
const MAIN_FOLDER_SQL = `(case "files"."source_kind" when 'manual' then (case when "files"."contractor_id" is null then '${fileMainFolder('manual', null)}' else '${fileMainFolder('manual', 'cp')}' end) ${FILE_SOURCE_KINDS.filter(
  (k) => k !== 'manual',
)
  .map((k) => {
    // Страховка: в текст запроса попадают только имена видов и папок из кода.
    if (!/^[a-z_]+$/.test(k)) throw new Error(`Неверный вид источника файла: ${k}`);
    return `when '${k}' then '${fileMainFolder(k, 'cp')}'`;
  })
  .join(' ')} else 'oth' end)`;
const MAIN_FOLDER = sql.raw(MAIN_FOLDER_SQL);

/** Ключ папки файла: своя — `f:<номер>`, иначе основная (`fileFolderKey`). */
export const FILE_FOLDER_KEY = sql.raw(
  `coalesce('f:' || "files"."folder_id"::text, ${MAIN_FOLDER_SQL})`,
);

/** Путь своей папки файла «Договоры / 2026» (мини П1, прототип v214 `fdKeyName`); у файла в основной — null. */
const OWN_FOLDER_NAME = fileFolderPathSql(files.folderId);

/** Порядок папок в сортировке: основные по порядку, свои — после них, по названию. */
const FOLDER_ORDER = sql.raw(
  `(case when "files"."folder_id" is not null then ${FILE_MAIN_FOLDERS.length} else (case ${MAIN_FOLDER_SQL} ${FILE_MAIN_FOLDERS.map((k, i) => `when '${k}' then ${i}`).join(' ')} end) end)`,
);

/**
 * Столбцы списка (прототип `renderFiles` → `grid` `files`): ключи — как у столбцов экрана. У общего файла
 * «Контрагент» пуст («(Пусто)» в фильтре), на экране — «общий файл».
 */
export function fileListColumns(o: Pick<FileListOptions, 't' | 'parts'>): ListColumns {
  const { t } = o;
  const kindText = sql`(case ${LIST_KIND} ${sql.join(
    FILE_SOURCE_KINDS.map((k) => sql`when ${k} then ${t(`files.kind.${k}`)}`),
    sql` `,
  )} end)`;
  return {
    name: { type: 'text', label: 'files.col.name', value: files.name },
    ext: {
      type: 'enum',
      label: 'files.col.ext',
      value: EXT,
      display: sql`coalesce(${EXT}, ${t('files.no_ext')})`,
    },
    kind: {
      type: 'enum',
      label: 'files.col.kind',
      value: LIST_KIND,
      display: kindText,
      sort: { value: KIND_ORDER, text: false },
    },
    // У файла контрагента со ссылками — и записи ссылок (доработки 16.11.2026, блок 2).
    src: {
      type: 'text',
      label: 'files.col.src',
      value: sql`concat_ws(' · ', ${byKind(o.parts, (p) => p.source)}, (case when ${files.sourceKind} in (${sql.join(
        FILE_LINKABLE_FILE_KINDS.map((k) => textLiteral(k)),
        sql`, `,
      )}) then ${linkedSourcesText(o.parts, t)} end))`,
    },
    cp: {
      type: 'enum',
      label: 'files.col.cp',
      value: files.contractorId,
      display: contractors.name,
      searchDisplay: sql`coalesce(${contractors.name}, ${t('files.cp.general')})`,
      sort: { value: contractors.name, text: true },
      digits: contractors.inn,
    },
    date: {
      type: 'date',
      label: 'files.col.date',
      value: sql`(${files.createdAt} at time zone 'Asia/Bishkek')::date`,
    },
    size: {
      type: 'int',
      label: 'files.col.size',
      value: files.sizeBytes,
      display: sizeText(t),
      total: true,
    },
    // «Папка» (доработки 19.12.2026, П9; прототип v211 столбец `fold`): своя папка или основная по
    // источнику; фильтр по ней — и панель папок слева.
    fold: {
      type: 'enum',
      label: 'files.col.fold',
      value: FILE_FOLDER_KEY,
      display: sql`coalesce(${OWN_FOLDER_NAME}, (case ${MAIN_FOLDER} ${sql.join(
        FILE_MAIN_FOLDERS.map((k) => sql`when ${k} then ${t(`files.fold.${k}`)}`),
        sql` `,
      )} end))`,
      sort: {
        value: sql`(lpad(${FOLDER_ORDER}::text, 2, '0') || coalesce(${OWN_FOLDER_NAME}, ''))`,
        text: true,
      },
    },
    by: { type: 'enum', label: 'files.col.by', value: UPLOADED_BY },
    desc: { type: 'text', label: 'files.col.desc', value: files.note },
    // «На странице контрагента» (прототип v74 `pgFileTxt`): «Да», «Скрыт», «—».
    pg: {
      type: 'enum',
      label: 'files.col.pg',
      value: PAGE_STATE,
      display: sql`(case ${PAGE_STATE} when 'yes' then ${t('files.pg.yes')} when 'hidden' then ${t('files.pg.hidden')} else '—' end)`,
    },
    createdAt: { type: 'datetime', label: 'grid.col.created_at', value: files.createdAt },
    updatedAt: { type: 'datetime', label: 'grid.col.updated_at', value: files.updatedAt },
    createdBy: { type: 'enum', label: 'grid.col.created_by', value: UPLOADED_BY },
    updatedBy: { type: 'enum', label: 'grid.col.updated_by', value: UPLOADED_BY },
  };
}

/**
 * Какие файлы видит сотрудник: загруженные, в области группы «Файловый менеджер» (общий файл — всем),
 * только видимых ему видов источника и записей.
 */
function listScope(o: Pick<FileListOptions, 'scope' | 'parts' | 'hidden'>): SQL {
  const kinds = Object.entries(o.parts).map(([kind, part]) =>
    and(eq(files.sourceKind, kind), part.visible),
  );
  return and(
    eq(files.state, 'ready'),
    o.scope ? or(isNull(files.contractorId), o.scope) : undefined,
    kinds.length ? or(...kinds) : sql`false`,
    o.hidden ? sql`not (${o.hidden})` : undefined,
  )!;
}

/**
 * Условие «файл виден сотруднику» над `files` и контрагентом файла (`contractors`) — для счётчика «Файлов»
 * в списке контрагентов (доработки 20.12.2026, П5; прототип v214 `cfile` по `allFiles`): там `contractors`
 * — строка списка, а файл — её.
 */
export function visibleFilesWhere(o: Pick<FileListOptions, 'scope' | 'parts' | 'hidden'>): SQL {
  return listScope(o);
}

function rowFields(parts: FileListParts) {
  return {
    id: files.id,
    name: files.name,
    contentType: files.contentType,
    sizeBytes: files.sizeBytes,
    sourceKind: files.sourceKind,
    sourceId: files.sourceId,
    source: byKind(parts, (p) => p.source),
    sourceRef: byKind(parts, (p) => p.ref),
    contractorId: files.contractorId,
    contractorName: contractors.name,
    contractorResponsible: contractors.responsibleEmployeeId,
    note: files.note,
    pageHidden: files.pageHidden,
    origin: files.origin,
    folderId: files.folderId,
    folderName: OWN_FOLDER_NAME,
    createdBy: files.createdBy,
    createdByName: uploader.shortName,
    createdAt: files.createdAt,
    replacedAt: files.replacedAt,
    replacedBy: files.replacedBy,
    replacedByName: sql<
      string | null
    >`(select e.short_name from employees e where e.user_id = ${files.replacedBy})`,
    updatedAt: files.updatedAt,
    version: files.version,
  };
}

/** Файлы с контрагентом файла и тем, кто загрузил. */
function fromFiles(tx: Tx, fields: object) {
  return tx
    .select(fields as Record<string, SQL>)
    .from(files)
    .leftJoin(contractors, eq(contractors.id, files.contractorId))
    .leftJoin(uploader, eq(uploader.userId, files.createdBy))
    .$dynamic();
}

const fileListFrom =
  (tx: Tx): ListFrom =>
  (fields) =>
    fromFiles(tx, fields);

/** Строка Файлового менеджера. */
export interface FileManagerRow {
  id: string;
  name: string;
  contentType: string;
  sizeBytes: number;
  sourceKind: string;
  sourceId: string | null;
  /** Источник, как на экране. */
  source: string;
  /** Чем ещё найти запись-источник (месяц значения показателя). */
  sourceRef: string | null;
  /** Контрагент файла; ответственный — для области «Свои контрагенты» других групп прав. */
  contractor: { id: string; name: string; responsibleEmployeeId: string | null } | null;
  note: string | null;
  pageHidden: boolean;
  origin: FileOrigin | null;
  /** Папка (доработки 19.12.2026, П9): основная по источнику и своя, если файл в ней. */
  folder: { main: FileMainFolder; own: { id: string; name: string } | null };
  createdBy: string;
  uploadedBy: string | null;
  createdAt: Date;
  /** Кто и когда заменил файл (прототип v95); файл не заменяли — null. */
  replaced: { by: string | null; at: Date } | null;
  updatedAt: Date;
  version: number;
}

type RowData = Record<keyof ReturnType<typeof rowFields>, unknown>;

function toRow(r: RowData): FileManagerRow {
  const contractorId = r.contractorId as string | null;
  return {
    id: r.id as string,
    name: r.name as string,
    contentType: r.contentType as string,
    sizeBytes: Number(r.sizeBytes),
    sourceKind: r.sourceKind as string,
    sourceId: (r.sourceId as string | null) ?? null,
    source: (r.source as string | null) ?? '',
    sourceRef: (r.sourceRef as string | null) ?? null,
    contractor: contractorId
      ? {
          id: contractorId,
          name: (r.contractorName as string | null) ?? '',
          responsibleEmployeeId: (r.contractorResponsible as string | null) ?? null,
        }
      : null,
    note: (r.note as string | null) ?? null,
    pageHidden: r.pageHidden === true,
    origin: (r.origin as FileOrigin | null) ?? null,
    folder: {
      main: fileMainFolder(r.sourceKind as string, contractorId),
      own: r.folderId
        ? { id: r.folderId as string, name: (r.folderName as string | null) ?? '' }
        : null,
    },
    createdBy: r.createdBy as string,
    uploadedBy: auditActorName(r.createdBy as string, r.createdByName as string | null),
    createdAt: r.createdAt as Date,
    replaced: r.replacedAt
      ? {
          by: auditActorName(r.replacedBy as string, r.replacedByName as string | null),
          at: r.replacedAt as Date,
        }
      : null,
    updatedAt: r.updatedAt as Date,
    version: r.version as number,
  };
}

const FILE_NATURAL = [files.createdAt, files.id];

/** Страница Файлового менеджера: сортировка, страница, фильтры, поиск и группы — на сервере. */
export async function listFilesPage(
  tx: Tx,
  query: ListQuery,
  o: FileListOptions,
): Promise<ListPageResult<FileManagerRow>> {
  const fields = rowFields(o.parts);
  const page = await selectListPage({
    query,
    columns: fileListColumns(o),
    natural: FILE_NATURAL,
    scope: listScope(o),
    select: ({ window, where, orderBy, limit, offset }) =>
      fromFiles(tx, { ...fields, ...window } as typeof fields & ListWindowFields)
        .where(where)
        .orderBy(...orderBy)
        .limit(limit)
        .offset(offset) as unknown as Promise<
        (RowData & {
          listTotal: number;
          listTotals: Record<string, number> | null;
          listGroups: string[] | null;
        })[]
      >,
    from: fileListFrom(tx),
  });
  return { ...page, rows: page.rows.map((r) => toRow(r as RowData)) };
}

/** Значения столбца для фильтра-галочек — среди видимых файлов. */
export function listFileValues(tx: Tx, key: string, o: FileListOptions, q?: string) {
  return selectListValues({
    columns: fileListColumns(o),
    key,
    scope: listScope(o),
    from: fileListFrom(tx),
    q,
  });
}

/** Файлы для выгрузки в Excel: все под поиском и фильтрами. */
export function exportFiles(tx: Tx, query: ListQuery, keys: readonly string[], o: FileListOptions) {
  return selectListExport({
    query,
    columns: fileListColumns(o),
    keys,
    natural: FILE_NATURAL,
    scope: listScope(o),
    from: fileListFrom(tx),
  });
}

/**
 * Плашки и «Хранилище файлов»: видимые файлы по видам источника и их общий объём (прототип: плашки
 * `renderFiles`, «Занято … · файлов: N» в «Моя организация» → «Настройки»).
 */
export async function fileKindCounts(
  tx: Tx,
  o: Pick<FileListOptions, 'scope' | 'parts' | 'hidden'>,
): Promise<{ kinds: Partial<Record<string, number>>; bytes: number; count: number }> {
  const rows = await tx
    .select({
      kind: sql<string>`${LIST_KIND}`,
      count: sql<number>`count(*)::int`,
      bytes: sql<string>`coalesce(sum(${files.sizeBytes}), 0)::text`,
    })
    .from(files)
    .leftJoin(contractors, eq(contractors.id, files.contractorId))
    .where(listScope(o))
    .groupBy(LIST_KIND);
  return {
    kinds: Object.fromEntries(rows.map((r) => [r.kind, r.count])),
    bytes: rows.reduce((sum, r) => sum + Number(r.bytes), 0),
    count: rows.reduce((sum, r) => sum + r.count, 0),
  };
}

/**
 * Панель папок (доработки 19.12.2026, П9; прототип v211 `fdSideHtml`, `fdChipsHtml`): число видимых
 * сотруднику файлов в каждой папке по ключу (`FILE_FOLDER_KEY`); `contractorId` — только файлы этого
 * контрагента (вкладка «Файлы» карточки).
 */
export async function fileFolderCounts(
  tx: Tx,
  o: Pick<FileListOptions, 'scope' | 'parts' | 'hidden'>,
  contractorId?: string,
): Promise<Record<string, number>> {
  const rows = await tx
    .select({ key: sql<string>`${FILE_FOLDER_KEY}`, count: sql<number>`count(*)::int` })
    .from(files)
    .leftJoin(contractors, eq(contractors.id, files.contractorId))
    .where(and(listScope(o), contractorId ? eq(files.contractorId, contractorId) : undefined))
    .groupBy(FILE_FOLDER_KEY);
  return Object.fromEntries(rows.map((r) => [r.key, r.count]));
}

/** Контрагент файла: для области «Свои контрагенты» и запрета загрузки к архивному. */
export async function fileContractor(
  tx: Tx,
  id: string,
): Promise<{ id: string; responsibleEmployeeId: string | null; archived: boolean } | null> {
  const [row] = await tx
    .select({
      id: contractors.id,
      responsibleEmployeeId: contractors.responsibleEmployeeId,
      archived: sql<boolean>`${contractors.serviceStatus} = 'archived'`,
    })
    .from(contractors)
    .where(eq(contractors.id, id));
  return row ?? null;
}

/** Контрагентов в окне «Загрузить файл» — не больше стольких (как в форме задачи). */
export const FILE_FORM_CONTRACTORS_MAX = 5000;

/**
 * Контрагенты окна «Загрузить файл» (прототип `visCps(false, 'files')`): не в архиве, в области
 * группы «Файловый менеджер», по названию; ИНН — для поиска в списке (прототип v93).
 */
export function fileFormContractors(
  tx: Tx,
  scope: SQL | undefined,
): Promise<{ id: string; name: string; inn: string }[]> {
  return tx
    .select({ id: contractors.id, name: contractors.name, inn: contractors.inn })
    .from(contractors)
    .where(and(ne(contractors.serviceStatus, 'archived'), scope))
    .orderBy(sql`${contractors.name} collate app.ru_natural`, asc(contractors.id))
    .limit(FILE_FORM_CONTRACTORS_MAX);
}
