import { FILE_FOLDER_DEPTH_MAX, RecordChangedError, RecordNotFoundError } from '@buhuchet/domain';
import { and, asc, eq, inArray, isNotNull, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import type { Tx } from '../client';
import { writeHistory } from '../history';
import { fileFolders, files } from '../schema';

/*
 * Свои папки файлов организации (доработки 19.12.2026, П9; прототип v211 modules/files.js — `fdEditDlg`,
 * `fdDel`, `fMoveSet`): один набор на организацию, файл стоит в одной папке (`files.folder_id`). С доработок
 * 20.12.2026 (мини П1–П2, прототип v214) папки вкладываются до 5 уровней и получают значок; удаление папки
 * поднимает её подпапки и файлы на уровень выше. Создание, правка и удаление пишутся в историю папки (вид
 * записи `file_folder`).
 */

/**
 * Путь своей папки «Договоры / 2026» по номеру папки (`folderId` — столбец или значение запроса); папки
 * нет — null (мини П1: столбец «Папка», плашки страницы контрагента, история). Видны только папки
 * организации контекста (RLS); глубина ограничена 5 уровнями и защищена от петли.
 */
export function fileFolderPathSql(folderId: SQL | AnyColumn): SQL<string | null> {
  return sql<string | null>`(with recursive up (id, parent_id, name, lv) as (
    select ${fileFolders.id}, ${fileFolders.parentId}, ${fileFolders.name}, 1
      from ${fileFolders} where ${fileFolders.id} = ${folderId}
    union all
    select p.id, p.parent_id, p.name, up.lv + 1
      from ${fileFolders} p join up on p.id = up.parent_id
     where up.lv < ${FILE_FOLDER_DEPTH_MAX}
  ) select string_agg(up.name, ' / ' order by up.lv desc) from up)`;
}

export interface FileFolderRow {
  id: string;
  name: string;
  /** Папка, внутри которой лежит эта; null — верхний уровень (мини П1). */
  parentId: string | null;
  /** Свой значок (мини П2); null — обычная папка. */
  icon: string | null;
  version: number;
}

const COLUMNS = {
  id: fileFolders.id,
  name: fileFolders.name,
  parentId: fileFolders.parentId,
  icon: fileFolders.icon,
  version: fileFolders.version,
};

/**
 * Свои папки организации по названию (прототип v214 `fdKids`: `localeCompare('ru')`; у нас — естественный
 * порядок списков `app.ru_natural`: «Папка 2» перед «Папка 10»). Из этого порядка строятся дерево, плитки,
 * плашки и выбор папки в окнах.
 */
export function listFileFolders(tx: Tx): Promise<FileFolderRow[]> {
  return tx
    .select(COLUMNS)
    .from(fileFolders)
    .orderBy(sql`${fileFolders.name} collate app.ru_natural`, asc(fileFolders.id));
}

/**
 * Все свои папки организации под блокировкой (мини П1): создание, правка и удаление папки проверяют дерево
 * (глубина, перенос в свою подпапку, повтор названия) и меняют его по очереди — две правки дерева
 * одновременно не обходят проверку друг друга. Папок не больше 50.
 */
export function lockFileFolders(tx: Tx): Promise<FileFolderRow[]> {
  return tx
    .select(COLUMNS)
    .from(fileFolders)
    .orderBy(asc(fileFolders.createdAt), asc(fileFolders.id))
    .for('update');
}

/** Своя папка организации; чужой и неверный номер — null. */
export async function getFileFolder(tx: Tx, id: string): Promise<FileFolderRow | null> {
  const [row] = await tx.select(COLUMNS).from(fileFolders).where(eq(fileFolders.id, id));
  return row ?? null;
}

/**
 * Новая папка (название и место уже проверены `folderNameProblem`, `folderWhereProblem` под
 * `lockFileFolders`). Повтор названия, который успел сохранить другой пользователь, ловит уникальный ключ
 * `file_folders_name_key`. `parentPath` — путь родителя для истории («Договоры / 2026»).
 */
export async function createFileFolder(
  tx: Tx,
  input: {
    orgId: string;
    name: string;
    parentId?: string | null;
    icon?: string | null;
    parentPath?: string;
  },
): Promise<FileFolderRow> {
  const [row] = await tx
    .insert(fileFolders)
    .values({
      orgId: input.orgId,
      name: input.name,
      parentId: input.parentId ?? null,
      icon: input.icon ?? null,
      createdBy: sql`app.current_user_id()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .returning(COLUMNS);
  await writeHistory(tx, {
    entity: 'file_folder',
    entityId: row!.id,
    action: 'create',
    changes: [
      { field: 'name', to: input.name },
      ...(input.parentId ? [{ field: 'parent', to: input.parentPath ?? '' }] : []),
      ...(input.icon ? [{ field: 'icon', to: input.icon }] : []),
    ],
  });
  return row!;
}

/**
 * Изменить папку по версии, которую видел пользователь (мини П1–П2: «Изменить» — название и значок,
 * «Переместить» — родитель): то же самое — без записи. В истории — «было → стало» по изменённому, место —
 * путями (`fromPath`, `toPath`).
 */
export async function updateFileFolder(
  tx: Tx,
  input: {
    id: string;
    name: string;
    parentId: string | null;
    icon: string | null;
    version: number;
    fromPath?: string;
    toPath?: string;
  },
): Promise<FileFolderRow> {
  const [old] = await tx
    .select(COLUMNS)
    .from(fileFolders)
    .where(eq(fileFolders.id, input.id))
    .for('update');
  if (!old) throw new RecordNotFoundError('file_folder', input.id);
  if (old.version !== input.version)
    throw new RecordChangedError('file_folder', input.id, old.version);
  const changes = [
    ...(old.name !== input.name ? [{ field: 'name', from: old.name, to: input.name }] : []),
    ...(old.parentId !== input.parentId
      ? [{ field: 'parent', from: input.fromPath ?? '', to: input.toPath ?? '' }]
      : []),
    ...(old.icon !== input.icon ? [{ field: 'icon', from: old.icon, to: input.icon }] : []),
  ];
  if (!changes.length) return old;
  const [row] = await tx
    .update(fileFolders)
    .set({
      name: input.name,
      parentId: input.parentId,
      icon: input.icon,
      updatedBy: sql`app.current_user_id()`,
      updatedAt: sql`now()`,
      version: sql`${fileFolders.version} + 1`,
    })
    .where(eq(fileFolders.id, input.id))
    .returning(COLUMNS);
  await writeHistory(tx, {
    entity: 'file_folder',
    entityId: input.id,
    action: 'update',
    changes,
  });
  return row!;
}

/**
 * Удалить папку по версии (прототип v214 `fdDel`): её подпапки переходят в папку уровнем выше (с новым
 * названием из `renames`, если там уже есть такое — « (2)»), её файлы — туда же; у папки верхнего уровня
 * подпапки становятся папками верхнего уровня, а файлы возвращаются в основные папки по источнику. Сами
 * файлы не удаляются. Вызывать под `lockFileFolders`. Ответ — название, сколько файлов было в папке (все,
 * не только видимые) и сколько подпапок поднято.
 */
export async function deleteFileFolder(
  tx: Tx,
  input: {
    id: string;
    version: number;
    renames?: ReadonlyMap<string, string>;
    /** Пути для истории подпапок: удаляемой папки и папки уровнем выше («» — верхний уровень). */
    fromPath?: string;
    toPath?: string;
  },
): Promise<{ name: string; files: number; folders: number }> {
  const [old] = await tx
    .select(COLUMNS)
    .from(fileFolders)
    .where(eq(fileFolders.id, input.id))
    .for('update');
  if (!old) throw new RecordNotFoundError('file_folder', input.id);
  if (old.version !== input.version)
    throw new RecordChangedError('file_folder', input.id, old.version);
  const [count] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(files)
    .where(and(eq(files.folderId, input.id), eq(files.state, 'ready')));
  const kids = await tx.select(COLUMNS).from(fileFolders).where(eq(fileFolders.parentId, input.id));
  for (const kid of kids) {
    const name = input.renames?.get(kid.id) ?? kid.name;
    await tx
      .update(fileFolders)
      .set({
        parentId: old.parentId,
        name,
        updatedBy: sql`app.current_user_id()`,
        updatedAt: sql`now()`,
        version: sql`${fileFolders.version} + 1`,
      })
      .where(eq(fileFolders.id, kid.id));
    await writeHistory(tx, {
      entity: 'file_folder',
      entityId: kid.id,
      action: 'update',
      changes: [
        { field: 'parent', from: input.fromPath ?? old.name, to: input.toPath ?? '' },
        ...(name !== kid.name ? [{ field: 'name', from: kid.name, to: name }] : []),
      ],
    });
  }
  // Файлы удаляемой папки — в папку уровнем выше; у верхнего уровня — в основные (ON DELETE SET NULL).
  if (old.parentId) {
    await tx.update(files).set({ folderId: old.parentId }).where(eq(files.folderId, input.id));
  }
  await tx.delete(fileFolders).where(eq(fileFolders.id, input.id));
  await writeHistory(tx, {
    entity: 'file_folder',
    entityId: input.id,
    action: 'delete',
    changes: [
      { field: 'name', from: old.name },
      { field: 'files', from: count?.n ?? 0 },
      ...(kids.length ? [{ field: 'folders', from: kids.length }] : []),
    ],
  });
  return { name: old.name, files: count?.n ?? 0, folders: kids.length };
}

/**
 * Перенести файлы в свою папку (`folderId`) или вернуть в основную (null): меняется только папка, файл
 * остаётся прикреплён к своей записи. Ответ — номера файлов, у которых папка правда сменилась.
 */
export async function moveFilesToFolder(
  tx: Tx,
  ids: readonly string[],
  folderId: string | null,
): Promise<string[]> {
  if (!ids.length) return [];
  const rows = await tx
    .update(files)
    .set({ folderId })
    .where(
      and(
        inArray(files.id, [...ids]),
        eq(files.state, 'ready'),
        folderId === null
          ? isNotNull(files.folderId)
          : sql`${files.folderId} is distinct from ${folderId}`,
      ),
    )
    .returning({ id: files.id });
  return rows.map((r) => r.id);
}
