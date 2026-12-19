import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  createFileFolder,
  deleteFileFolder,
  fileFolderCounts,
  getFile,
  getFileFolder,
  listFileFolders,
  moveFilesToFolder,
  renameFileFolder,
  uniqueViolation,
  withOrgContext,
  writeHistory,
  type FileFolderRow,
  type Tx,
} from '@buhuchet/db';
import {
  cleanFolderName,
  FILE_MAIN_FOLDERS,
  fileMainFolder,
  folderNameProblem,
  hasPermission,
  type FolderProblem,
} from '@buhuchet/domain';
import {
  FileFolder,
  FileFolderCreate,
  FileFolderDeleted,
  FileFolderDeleteQuery,
  FileFolderParam,
  FileFolderRename,
  FileFolders,
  FileFoldersQuery,
  FileMoved,
  FileMoveInput,
} from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail, versionedSaveResponses } from '../../errors';
import { orgContextOf, requirePermission } from '../../middleware/access';
import { serverTexts } from '../l10n/texts';
import { error, requireFilesFeature, subjectOf, visibleSource } from './files';
import { managerListOptions } from './manager';

/*
 * Папки файлов (доработки 19.12.2026, П9; прототип v211 modules/files.js — `fdSideHtml`, `fdEditDlg`,
 * `fdDel`, `fMoveDlg`, `fMoveSet`; ТЗ «Доработки 19.12.2026», П9). Основные папки — по источнику файла,
 * свои — один набор на организацию. Панель папок видит тот, кто видит файлы («Просматривать файлы»),
 * число у папки — только видимые ему файлы; создать, переименовать и удалить свою папку — право
 * «Управлять папками»; перенести файл — «Загружать файлы» и тот же доступ к файлу, что у его открытия
 * (область группы «Файловый менеджер» по контрагенту файла, видимость записи-источника): файл чужого
 * контрагента не переносится. Перенос пишется в историю записи файла, как «Изменить файл».
 */

type Texts = Awaited<ReturnType<typeof serverTexts>>;

const noAuth = { description: 'Нет входа', content: error };
const nameProblems = {
  description:
    'Название пустое, длиннее 60 знаков, совпадает со своей или основной папкой; своих папок уже 50',
  content: error,
};

/** Названия основных папок из словаря — для запрета повтора (прототип `fdNameErr`). */
const mainNames = (t: Texts) => FILE_MAIN_FOLDERS.map((k) => t(`files.fold.${k}`));

function failName(t: Texts, problem: FolderProblem): never {
  return apiFail(400, problem, t(`err.${problem}`), { field: 'name' });
}

/** Повтор названия, который успел сохранить другой пользователь, — тем же отказом, а не 500. */
async function guardTaken<T>(t: Texts, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (uniqueViolation(e) === 'file_folders_name_key') failName(t, 'folder_name_taken');
    throw e;
  }
}

export const listFoldersRoute = createRoute({
  method: 'get',
  path: '/files/folders',
  tags: ['files'],
  summary: 'Панель папок: свои папки и число видимых файлов в каждой папке',
  middleware: [requirePermission('filesView')] as const,
  request: { query: FileFoldersQuery },
  responses: {
    200: {
      description:
        'Свои папки по порядку создания, число видимых сотруднику файлов по ключу папки и всего; с `cp` — только файлы этого контрагента',
      content: { 'application/json': { schema: FileFolders } },
    },
    401: noAuth,
    403: {
      description: 'Нет права «Просматривать файлы» или «Файлы в карточках» выключены',
      content: error,
    },
  },
});

export function listFoldersHandler(deps: ApiDeps): RouteHandler<typeof listFoldersRoute, AppEnv> {
  return async (c) => {
    const { cp } = c.req.valid('query');
    const ctx = orgContextOf(c);
    const t = await serverTexts(deps);
    const out = await withOrgContext(deps.db, ctx, async (tx) => {
      await requireFilesFeature(tx, ctx.orgId);
      const counts = await fileFolderCounts(tx, await managerListOptions(deps, tx, c, t), cp);
      return { items: await listFileFolders(tx), counts };
    });
    return c.json(
      {
        items: out.items,
        counts: out.counts,
        total: Object.values(out.counts).reduce((a, n) => a + n, 0),
        canManage: hasPermission(subjectOf(c), 'filesFolders'),
      },
      200,
    );
  };
}

const manageForbidden = {
  description: 'Нет права «Управлять папками» или «Файлы в карточках» выключены',
  content: error,
};

export const createFolderRoute = createRoute({
  method: 'post',
  path: '/files/folders',
  tags: ['files'],
  summary: 'Окно «Новая папка»',
  middleware: [requirePermission('filesView'), requirePermission('filesFolders')] as const,
  request: {
    body: { required: true, content: { 'application/json': { schema: FileFolderCreate } } },
  },
  responses: {
    200: {
      description: 'Папка создана (в истории папки — «Создана папка»)',
      content: { 'application/json': { schema: FileFolder } },
    },
    400: nameProblems,
    401: noAuth,
    403: manageForbidden,
  },
});

/** Названия других своих папок организации (кроме `except`). */
async function otherNames(tx: Tx, except?: string): Promise<string[]> {
  return (await listFileFolders(tx)).filter((f) => f.id !== except).map((f) => f.name);
}

export function createFolderHandler(deps: ApiDeps): RouteHandler<typeof createFolderRoute, AppEnv> {
  return async (c) => {
    const name = cleanFolderName(c.req.valid('json').name);
    const ctx = orgContextOf(c);
    const t = await serverTexts(deps);
    const row = await guardTaken(t, () =>
      withOrgContext(deps.db, ctx, async (tx) => {
        await requireFilesFeature(tx, ctx.orgId);
        const problem = folderNameProblem(name, {
          others: await otherNames(tx),
          mains: mainNames(t),
          creating: true,
        });
        if (problem) failName(t, problem);
        return createFileFolder(tx, { orgId: ctx.orgId, name });
      }),
    );
    return c.json(row, 200);
  };
}

export const renameFolderRoute = createRoute({
  method: 'put',
  path: '/files/folders/{id}',
  tags: ['files'],
  summary: 'Окно «Переименовать папку»',
  middleware: [requirePermission('filesView'), requirePermission('filesFolders')] as const,
  request: {
    params: FileFolderParam,
    body: { required: true, content: { 'application/json': { schema: FileFolderRename } } },
  },
  responses: {
    200: {
      description:
        'Папка переименована (в истории папки — «было → стало»; то же название — без записи)',
      content: { 'application/json': { schema: FileFolder } },
    },
    400: nameProblems,
    401: noAuth,
    403: manageForbidden,
    ...versionedSaveResponses,
  },
});

export function renameFolderHandler(deps: ApiDeps): RouteHandler<typeof renameFolderRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const name = cleanFolderName(body.name);
    const ctx = orgContextOf(c);
    const t = await serverTexts(deps);
    const row = await guardTaken(t, () =>
      withOrgContext(deps.db, ctx, async (tx) => {
        await requireFilesFeature(tx, ctx.orgId);
        const problem = folderNameProblem(name, {
          others: await otherNames(tx, id),
          mains: mainNames(t),
          creating: false,
        });
        if (problem) failName(t, problem);
        return renameFileFolder(tx, { id, name, version: body.version });
      }),
    );
    return c.json(row, 200);
  };
}

export const deleteFolderRoute = createRoute({
  method: 'delete',
  path: '/files/folders/{id}',
  tags: ['files'],
  summary: 'Удалить свою папку: её файлы вернутся в основные папки',
  middleware: [requirePermission('filesView'), requirePermission('filesFolders')] as const,
  request: { params: FileFolderParam, query: FileFolderDeleteQuery },
  responses: {
    200: {
      description:
        'Папка удалена, её файлы — в основных папках по источнику; сами файлы не удаляются',
      content: { 'application/json': { schema: FileFolderDeleted } },
    },
    401: noAuth,
    403: manageForbidden,
    ...versionedSaveResponses,
  },
});

export function deleteFolderHandler(deps: ApiDeps): RouteHandler<typeof deleteFolderRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version } = c.req.valid('query');
    const ctx = orgContextOf(c);
    const out = await withOrgContext(deps.db, ctx, async (tx) => {
      await requireFilesFeature(tx, ctx.orgId);
      return deleteFileFolder(tx, { id, version });
    });
    return c.json({ files: out.files }, 200);
  };
}

export const moveFilesRoute = createRoute({
  method: 'post',
  path: '/files/move',
  tags: ['files'],
  summary: '«Переместить в папку» и «В папку»: файлы — в свою папку или в основные',
  middleware: [requirePermission('filesView'), requirePermission('filesUpload')] as const,
  request: {
    body: { required: true, content: { 'application/json': { schema: FileMoveInput } } },
  },
  responses: {
    200: {
      description:
        'Сколько файлов перенесено (в истории записи каждого — «Файл «…» перемещён в папку «…»»); уже стоявшие в этой папке не считаются',
      content: { 'application/json': { schema: FileMoved } },
    },
    400: { description: 'Неверный список файлов', content: error },
    401: noAuth,
    403: {
      description: 'Нет права «Загружать файлы» или «Файлы в карточках» выключены',
      content: error,
    },
    404: {
      description:
        'Папки нет (её удалили) или файла нет, он удалён или не виден сотруднику (контрагент вне его области): не переносится ни один файл',
      content: error,
    },
  },
});

/** Название папки файла для истории: своя — её название, основная — из словаря. */
function folderLabel(
  t: Texts,
  folders: ReadonlyMap<string, FileFolderRow>,
  file: { sourceKind: string; contractorId: string | null; folderId: string | null },
): string {
  const own = file.folderId ? folders.get(file.folderId) : undefined;
  return own ? own.name : t(`files.fold.${fileMainFolder(file.sourceKind, file.contractorId)}`);
}

export function moveFilesHandler(deps: ApiDeps): RouteHandler<typeof moveFilesRoute, AppEnv> {
  return async (c) => {
    const { ids, folderId } = c.req.valid('json');
    const ctx = orgContextOf(c);
    const subject = subjectOf(c);
    const t = await serverTexts(deps);
    const moved = await withOrgContext(deps.db, ctx, async (tx) => {
      await requireFilesFeature(tx, ctx.orgId);
      if (folderId && !(await getFileFolder(tx, folderId))) {
        apiFail(404, 'folder_not_found', t('err.folder_not_found'));
      }
      const folders = new Map((await listFileFolders(tx)).map((f) => [f.id, f]));
      const unique = [...new Set(ids)];
      // Каждый файл — так же, как при открытии: загружен, виден сотруднику, его запись видна.
      const checked = [];
      for (const id of unique) {
        const file = await getFile(tx, id, { lock: true });
        if (!file || file.state !== 'ready') apiFail(404, 'not_found', 'Файл не найден');
        const record = await visibleSource(deps, tx, subject, file.sourceKind, file.sourceId, file);
        checked.push({ file, record });
      }
      const done = new Set(await moveFilesToFolder(tx, unique, folderId));
      for (const { file, record } of checked) {
        if (!done.has(file.id)) continue;
        await writeHistory(tx, {
          ...record.history(file.id),
          action: 'file_edit',
          changes: [
            { field: 'file', to: file.name },
            {
              field: 'folder',
              from: folderLabel(t, folders, file),
              to: folderLabel(t, folders, { ...file, folderId }),
            },
          ],
        });
      }
      return done.size;
    });
    return c.json({ moved }, 200);
  };
}
