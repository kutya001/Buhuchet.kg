import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  createFileFolder,
  deleteFileFolder,
  fileFolderCounts,
  getFile,
  getFileFolder,
  listFileFolders,
  lockFileFolders,
  moveFilesToFolder,
  uniqueViolation,
  updateFileFolder,
  withOrgContext,
  writeHistory,
  type FileFolderRow,
  type Tx,
} from '@buhuchet/db';
import {
  cleanFolderName,
  FILE_MAIN_FOLDERS,
  fileMainFolder,
  folderFreeName,
  folderIcon,
  folderNameProblem,
  folderParentOf,
  folderPath,
  folderSiblingNames,
  folderWhereProblem,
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
 *
 * Дерево папок (доработки 20.12.2026, мини П1–П2; прототип v214 `fdEditDlg`, `fdMoveDlg`, `fdDel`): папка
 * лежит в другой своей папке до 5 уровней и носит значок; название не повторяется внутри одной папки, на
 * верхнем уровне — и с основными. Правки дерева идут под блокировкой всех папок организации
 * (`lockFileFolders`): две одновременные правки не обходят проверки друг друга.
 */

type Texts = Awaited<ReturnType<typeof serverTexts>>;

const noAuth = { description: 'Нет входа', content: error };
const nameProblems = {
  description:
    'Название пустое, длиннее 60 знаков, совпадает с папкой в той же папке (на верхнем уровне — и с основной); своих папок уже 50; папки-родителя нет, папку кладут в неё саму или в её подпапку, глубже 5 уровней',
  content: error,
};

/** Названия основных папок из словаря — для запрета повтора (прототип `fdNameErr`). */
const mainNames = (t: Texts) => FILE_MAIN_FOLDERS.map((k) => t(`files.fold.${k}`));

function failName(t: Texts, problem: FolderProblem): never {
  return apiFail(400, problem, t(`err.${problem}`), { field: 'name' });
}

/** Место папки не подходит: родителя нет, своя подпапка, глубже 5 уровней — поле «Внутри папки». */
function failWhere(t: Texts, problem: FolderProblem): never {
  return apiFail(400, problem, t(`err.${problem}`), { field: 'parentId' });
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

/** Папка в ответе: без своего значка — `folder`. */
function folderOut(row: FileFolderRow) {
  return { ...row, icon: folderIcon(row.icon) };
}

/** Значок для записи: обычная папка хранится пустым. */
function iconIn(icon: string | undefined): string | null {
  return !icon || icon === 'folder' ? null : icon;
}

/**
 * Название и место папки (`folderId` null — новая) под блокировкой дерева: место по `folderWhereProblem`,
 * название — среди папок той же родительской папки, на верхнем уровне — и среди основных.
 */
function checkFolder(
  t: Texts,
  tree: readonly FileFolderRow[],
  o: { name: string; folderId: string | null; parentId: string | null },
): void {
  const where = folderWhereProblem(tree, o.folderId, o.parentId);
  if (where) failWhere(t, where);
  const problem = folderNameProblem(o.name, {
    others: folderSiblingNames(tree, o.parentId, o.folderId ?? undefined),
    mains: mainNames(t),
    creating: !o.folderId,
    top: !o.parentId,
    total: tree.length,
  });
  if (problem) failName(t, problem);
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
        'Свои папки по порядку создания (с родителем и значком), число видимых сотруднику файлов по ключу папки и всего; с `cp` — только файлы этого контрагента',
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
        items: out.items.map(folderOut),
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
  summary: 'Окно «Новая папка» и «Новая подпапка»',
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

export function createFolderHandler(deps: ApiDeps): RouteHandler<typeof createFolderRoute, AppEnv> {
  return async (c) => {
    const body = c.req.valid('json');
    const name = cleanFolderName(body.name);
    const parentId = body.parentId ?? null;
    const ctx = orgContextOf(c);
    const t = await serverTexts(deps);
    const row = await guardTaken(t, () =>
      withOrgContext(deps.db, ctx, async (tx: Tx) => {
        await requireFilesFeature(tx, ctx.orgId);
        const tree = await lockFileFolders(tx);
        checkFolder(t, tree, { name, folderId: null, parentId });
        return createFileFolder(tx, {
          orgId: ctx.orgId,
          name,
          parentId,
          icon: iconIn(body.icon),
          parentPath: parentId ? folderPath(tree, parentId) : undefined,
        });
      }),
    );
    return c.json(folderOut(row), 200);
  };
}

export const renameFolderRoute = createRoute({
  method: 'put',
  path: '/files/folders/{id}',
  tags: ['files'],
  summary: 'Окно «Изменить папку» (название, место, значок) и «Переместить папку»',
  middleware: [requirePermission('filesView'), requirePermission('filesFolders')] as const,
  request: {
    params: FileFolderParam,
    body: { required: true, content: { 'application/json': { schema: FileFolderRename } } },
  },
  responses: {
    200: {
      description:
        'Папка изменена (в истории папки — «было → стало», место — путями; ничего не изменилось — без записи); переезжает вместе с подпапками и файлами',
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
      withOrgContext(deps.db, ctx, async (tx: Tx) => {
        await requireFilesFeature(tx, ctx.orgId);
        const tree = await lockFileFolders(tx);
        const old = tree.find((f) => f.id === id);
        // Чужой и удалённый номер — отказом «записи нет» (404) из самой правки.
        if (!old) {
          return updateFileFolder(tx, {
            id,
            name,
            parentId: null,
            icon: null,
            version: body.version,
          });
        }
        const parentId = body.parentId === undefined ? old.parentId : body.parentId;
        const icon = body.icon === undefined ? old.icon : iconIn(body.icon);
        checkFolder(t, tree, { name, folderId: id, parentId });
        const fromParent = folderParentOf(tree, id);
        return updateFileFolder(tx, {
          id,
          name,
          parentId,
          icon,
          version: body.version,
          fromPath: fromParent ? folderPath(tree, fromParent) : '',
          toPath: parentId ? folderPath(tree, parentId) : '',
        });
      }),
    );
    return c.json(folderOut(row), 200);
  };
}

export const deleteFolderRoute = createRoute({
  method: 'delete',
  path: '/files/folders/{id}',
  tags: ['files'],
  summary: 'Удалить свою папку: подпапки и файлы перейдут на уровень выше',
  middleware: [requirePermission('filesView'), requirePermission('filesFolders')] as const,
  request: { params: FileFolderParam, query: FileFolderDeleteQuery },
  responses: {
    200: {
      description:
        'Папка удалена: подпапки — в папке уровнем выше (повтор названия — « (2)»), файлы — туда же, у папки верхнего уровня — в основных папках по источнику; сами файлы не удаляются',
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
    const t = await serverTexts(deps);
    const out = await withOrgContext(deps.db, ctx, async (tx: Tx) => {
      await requireFilesFeature(tx, ctx.orgId);
      const tree = await lockFileFolders(tx);
      const old = tree.find((f) => f.id === id);
      const renames = new Map<string, string>();
      const paths = { fromPath: '', toPath: '' };
      if (old) {
        // Подпапки поднимаются по одной (прототип `fdFree`): занятые там названия — соседи удаляемой папки
        // (и она сама, пока не удалена), на верхнем уровне — ещё основные папки, и уже поднятые подпапки.
        const parentId = folderParentOf(tree, id);
        const taken = [...folderSiblingNames(tree, parentId), ...(parentId ? [] : mainNames(t))];
        paths.fromPath = folderPath(tree, id);
        paths.toPath = parentId ? folderPath(tree, parentId) : '';
        for (const kid of tree.filter((f) => folderParentOf(tree, f.id) === id)) {
          const name = folderFreeName(kid.name, taken);
          if (name !== kid.name) renames.set(kid.id, name);
          taken.push(name);
        }
      }
      return deleteFileFolder(tx, { id, version, renames, ...paths });
    });
    return c.json({ files: out.files, folders: out.folders }, 200);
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

/** Название папки файла для истории: своя — её путь («Договоры / 2026»), основная — из словаря. */
function folderLabel(
  t: Texts,
  folders: readonly FileFolderRow[],
  file: { sourceKind: string; contractorId: string | null; folderId: string | null },
): string {
  const own = file.folderId ? folders.find((f) => f.id === file.folderId) : undefined;
  return own
    ? folderPath(folders, own.id)
    : t(`files.fold.${fileMainFolder(file.sourceKind, file.contractorId)}`);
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
      const folders = await listFileFolders(tx);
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
