import { RecordChangedError, RecordNotFoundError } from '@buhuchet/domain';
import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { Tx } from '../client';
import { writeHistory } from '../history';
import { fileFolders, files } from '../schema';

/*
 * Свои папки файлов организации (доработки 19.12.2026, П9; прототип v211 modules/files.js — `fdEditDlg`,
 * `fdDel`, `fMoveSet`): один набор на организацию, файл стоит в одной папке (`files.folder_id`).
 * Удаление папки возвращает её файлы в основные папки (внешний ключ ON DELETE SET NULL (folder_id)).
 * Создание, переименование и удаление пишутся в историю папки (вид записи `file_folder`).
 */

export interface FileFolderRow {
  id: string;
  name: string;
  version: number;
}

const COLUMNS = { id: fileFolders.id, name: fileFolders.name, version: fileFolders.version };

/** Свои папки организации по порядку создания (прототип: порядок `ORG.folders`). */
export function listFileFolders(tx: Tx): Promise<FileFolderRow[]> {
  return tx
    .select(COLUMNS)
    .from(fileFolders)
    .orderBy(asc(fileFolders.createdAt), asc(fileFolders.id));
}

/** Своя папка организации; чужой и неверный номер — null. */
export async function getFileFolder(tx: Tx, id: string): Promise<FileFolderRow | null> {
  const [row] = await tx.select(COLUMNS).from(fileFolders).where(eq(fileFolders.id, id));
  return row ?? null;
}

/**
 * Новая папка (название уже проверено `folderNameProblem`). Повтор названия, который успел сохранить
 * другой пользователь, ловит уникальный ключ `file_folders_name_key`.
 */
export async function createFileFolder(
  tx: Tx,
  input: { orgId: string; name: string },
): Promise<FileFolderRow> {
  const [row] = await tx
    .insert(fileFolders)
    .values({
      orgId: input.orgId,
      name: input.name,
      createdBy: sql`app.current_user_id()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .returning(COLUMNS);
  await writeHistory(tx, {
    entity: 'file_folder',
    entityId: row!.id,
    action: 'create',
    changes: [{ field: 'name', to: input.name }],
  });
  return row!;
}

/** Переименовать папку по версии, которую видел пользователь; то же название — без записи. */
export async function renameFileFolder(
  tx: Tx,
  input: { id: string; name: string; version: number },
): Promise<FileFolderRow> {
  const [old] = await tx
    .select(COLUMNS)
    .from(fileFolders)
    .where(eq(fileFolders.id, input.id))
    .for('update');
  if (!old) throw new RecordNotFoundError('file_folder', input.id);
  if (old.version !== input.version)
    throw new RecordChangedError('file_folder', input.id, old.version);
  if (old.name === input.name) return old;
  const [row] = await tx
    .update(fileFolders)
    .set({
      name: input.name,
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
    changes: [{ field: 'name', from: old.name, to: input.name }],
  });
  return row!;
}

/**
 * Удалить папку по версии (прототип `fdDel`): её файлы возвращаются в основные папки по источнику,
 * сами файлы не удаляются. Ответ — название и сколько файлов было в папке (все, не только видимые).
 */
export async function deleteFileFolder(
  tx: Tx,
  input: { id: string; version: number },
): Promise<{ name: string; files: number }> {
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
  await tx.delete(fileFolders).where(eq(fileFolders.id, input.id));
  await writeHistory(tx, {
    entity: 'file_folder',
    entityId: input.id,
    action: 'delete',
    changes: [
      { field: 'name', from: old.name },
      { field: 'files', from: count?.n ?? 0 },
    ],
  });
  return { name: old.name, files: count?.n ?? 0 };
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
