'use client';

import {
  cleanFolderName,
  FILE_FOLDER_DEPTH_MAX,
  FILE_FOLDER_ICONS,
  FILE_FOLDER_NAME_MAX,
  FILE_FOLDERS_MAX,
  FILE_MAIN_FOLDER_ICONS,
  FILE_MAIN_FOLDERS,
  fileFolderKey,
  folderChain,
  folderFlat,
  folderNameProblem,
  folderParentOf,
  folderPath,
  folderSiblingNames,
  folderTotal,
  folderWhereProblem,
  isFileMainFolder,
  OWN_FOLDER_PREFIX,
  pluralForm,
  type FileFolderIcon,
  type FileMainFolder,
} from '@buhuchet/domain';
import {
  FILE_MOVE_MAX,
  FileFolder,
  FileFolders,
  FileMoved,
  type FileFolderOf,
} from '@buhuchet/shared';
import {
  ActionMenu,
  buttonClass,
  CHECKBOX_CLASS,
  ConfirmDialog,
  Field,
  Hint,
  Icon,
  iconButtonClass,
  inputClass,
  Modal,
  PHONE_QUERY,
  useMediaQuery,
  useToast,
  type ActionEntry,
  type IconName,
  type MenuPlace,
} from '@buhuchet/ui';
import { queryOptions, useQuery } from '@tanstack/react-query';
import {
  useCallback,
  useEffect,
  useId,
  useState,
  type DragEvent,
  type FormEvent,
  type ReactNode,
} from 'react';
import { api, apiFailure, callApi, type ApiResult } from '../api-client';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { useErrorText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { useFilesRefresh } from './files-data';

/*
 * Папки файлов (доработки 19.12.2026, П9; прототип v211 modules/files.js — `fdSideHtml`, `fdEditDlg`,
 * `fdDel`, `fMoveDlg`, `fdChipsHtml`): основные папки — по источнику файла, их нельзя переименовать и
 * удалить; свои папки — один набор на организацию (право «Управлять папками»). Перенести файл — право
 * «Загружать файлы»; число у папки — только видимые сотруднику файлы (считает сервер).
 *
 * Дерево (доработки 20.12.2026, мини П1–П2; прототип v214 `fdSideHtml`, `fdCurHtml`, `fdMenuItems`,
 * `fdMoveDlg`, `fdIcPick`): свои папки вкладываются до 5 уровней и носят значок; в панели — дерево со
 * стрелками (раскрытые ветки помнятся на устройстве у пользователя), над списком — путь и плитки
 * подпапок, меню папки — «…» и правая кнопка мыши, на ПК папку можно перетащить на другую. Число у своей
 * папки — вместе с вложенными. Проверки дерева повторяет сервер.
 */

/** Свои папки организации и число видимых файлов в каждой папке (`cp` — только этого контрагента). */
export const fileFoldersQuery = (cp?: string) =>
  queryOptions({
    queryKey: ['files', 'folders', cp ?? ''],
    queryFn: async () => {
      const res = await api.api.files.folders.$get({ query: cp ? { cp } : {} });
      if (!res.ok) throw await apiFailure(res);
      return FileFolders.parse(await res.json());
    },
  });

/** Ключ папки файла: `rep`, `doc`… — основная, `f:<номер>` — своя (прототип `o.folder`). */
export const folderKeyOf = (file: { folder: FileFolderOf }) =>
  fileFolderKey(file.folder.main, file.folder.own?.id ?? null);

export const mainFolderName = (t: Translate, key: FileMainFolder) => t(`files.fold.${key}`);

/**
 * Название папки файла: своя — её путь «Договоры / 2026» (его отдаёт сервер), иначе основная из словаря
 * (прототип v214 `fdKeyName`).
 */
export const folderOfName = (t: Translate, folder: FileFolderOf) =>
  folder.own?.name ?? mainFolderName(t, folder.main);

/** Название папки по ключу: своя — путём; своей папки уже нет — пусто. */
export function folderKeyName(t: Translate, key: string, own: readonly FileFolder[]): string {
  if (isFileMainFolder(key)) return mainFolderName(t, key);
  const id = key.slice(OWN_FOLDER_PREFIX.length);
  return own.some((f) => f.id === id) ? folderPath(own, id) : '';
}

/** Значок папки по ключу: основная — свой из набора, своя — выбранный (прототип v214 `fdKeyIc`). */
export function folderIcon(key: string, own: readonly FileFolder[] = []): IconName {
  if (isFileMainFolder(key)) return FILE_MAIN_FOLDER_ICONS[key] as IconName;
  const id = key.slice(OWN_FOLDER_PREFIX.length);
  return own.find((f) => f.id === id)?.icon ?? 'folder';
}

/** Ключ открытой своей папки → её номер (загрузка в открытую папку, прототип `uploadDlg(c0, FD_OPEN)`). */
export const ownFolderId = (key: string): string | null =>
  key.startsWith(OWN_FOLDER_PREFIX) ? key.slice(OWN_FOLDER_PREFIX.length) : null;

const ownKey = (id: string) => `${OWN_FOLDER_PREFIX}${id}`;

const NAME_CODES = new Set([
  'folder_name_empty',
  'folder_name_long',
  'folder_name_taken',
  'folder_name_taken_here',
]);
const WHERE_CODES = new Set(['folder_move_self', 'folder_depth']);

/** Отказ сервера по полю «Внутри папки»: своя подпапка, глубже 5, папки-родителя уже нет. */
function whereRefusal(res: ApiResult<unknown>): boolean {
  if (res.ok) return false;
  const field = (res.error.details as { field?: unknown } | undefined)?.field;
  return WHERE_CODES.has(res.error.code) || field === 'parentId';
}

/** Ответ «папку удалили» или «папку изменил другой» — перечитать и закрыть окно с сообщением. */
const gone = (res: ApiResult<unknown>) => !res.ok && (res.status === 404 || res.status === 409);

/** Названия основных папок из словаря — повтор с ними запрещён на верхнем уровне. */
const mainNames = (t: Translate) => FILE_MAIN_FOLDERS.map((k) => mainFolderName(t, k));

/**
 * Выбор значка своей папки (мини П2, прототип v214 `fdIcPick`): 16 значков набора, сначала обычная
 * папка; на ПК — 8 в ряд.
 */
function IconPick({
  id,
  value,
  onChange,
}: {
  id: string;
  value: FileFolderIcon;
  onChange: (icon: FileFolderIcon) => void;
}) {
  const t = useT();
  return (
    <div
      id={id}
      role="radiogroup"
      aria-label={t('files.fold.icon_aria')}
      data-folder-icons=""
      className="grid grid-cols-[repeat(8,40px)] gap-1.5 max-md:grid-cols-[repeat(auto-fill,40px)]"
    >
      {FILE_FOLDER_ICONS.map((k, i) => (
        <label
          key={k}
          title={t('files.fold.icon')}
          className="relative inline-flex size-10 cursor-pointer items-center justify-center rounded-lg border border-line text-muted hover:bg-hover has-checked:border-accent has-checked:bg-sel has-checked:text-accent has-focus-visible:outline-2 has-focus-visible:outline-offset-1 has-focus-visible:outline-accent"
        >
          <input
            type="radio"
            name={`${id}-icon`}
            value={k}
            data-folder-icon={k}
            aria-label={`${t('files.fold.icon')} ${i + 1}`}
            className="pointer-events-none absolute opacity-0"
            checked={value === k}
            onChange={() => onChange(k)}
          />
          <Icon name={k} />
        </label>
      ))}
    </div>
  );
}

/**
 * Окно «Новая папка» / «Новая подпапка» / «Изменить папку» (прототип v214 `fdEditDlg`): название до 60
 * знаков без повторов в одной папке (на верхнем уровне — и с основными), «Внутри папки» — дерево своих
 * папок (недоступные — серым), «Значок»; Enter — сохранить. `parent` — где создать новую (открытая своя
 * папка), `onSaved` — папка после сохранения.
 */
export function FolderEditDialog({
  folder,
  parent = null,
  own,
  open,
  onClose,
  onSaved,
}: {
  /** Изменить эту папку; null — новая папка. */
  folder: FileFolder | null;
  parent?: string | null;
  own: readonly FileFolder[];
  open: boolean;
  onClose: () => void;
  onSaved?: (folder: FileFolder) => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useFilesRefresh();
  const id = useId();
  // Новая — внутри открытой своей папки, если туда можно; иначе на верхнем уровне (прототип `p0`).
  const start = folder
    ? (folderParentOf(own, folder.id) ?? '')
    : parent && own.some((f) => f.id === parent) && !folderWhereProblem(own, null, parent)
      ? parent
      : '';
  const [name, setName] = useState(folder?.name ?? '');
  const [where, setWhere] = useState(start);
  const [icon, setIcon] = useState<FileFolderIcon>(folder?.icon ?? 'folder');
  const [error, setError] = useState<{ name?: string; where?: string }>({});
  const [busy, setBusy] = useState(false);
  const showWhere = own.length > (folder ? 1 : 0);
  const title = folder
    ? t('files.fold.rename_title')
    : t(start ? 'files.fold.new_sub' : 'files.fold.new');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const clean = cleanFolderName(name);
    const parentId = where || null;
    const nameProblem = folderNameProblem(clean, {
      others: folderSiblingNames(own, parentId, folder?.id),
      mains: mainNames(t),
      creating: !folder,
      top: !parentId,
      total: own.length,
    });
    if (nameProblem) return setError({ name: t(`err.${nameProblem}`) });
    const whereProblem = folderWhereProblem(own, folder?.id ?? null, parentId);
    if (whereProblem) return setError({ where: t(`err.${whereProblem}`) });
    if (folder && clean === folder.name && where === start && icon === folder.icon)
      return onClose();
    setBusy(true);
    const res = await callApi(() =>
      folder
        ? api.api.files.folders[':id'].$put({
            param: { id: folder.id },
            json: { name: clean, parentId, icon, version: folder.version },
          })
        : api.api.files.folders.$post({ json: { name: clean, parentId, icon } }),
    );
    setBusy(false);
    if (res.ok) {
      await refresh();
      onClose();
      toast(t(folder ? 'files.fold.renamed' : 'files.fold.created'), { icon: 'folder' });
      onSaved?.(FileFolder.parse(res.data));
      return;
    }
    if (NAME_CODES.has(res.error.code)) return setError({ name: errorText(res.error) });
    if (whereRefusal(res)) {
      await refresh();
      return setError({ where: errorText(res.error) });
    }
    toast(errorText(res.error), { bad: true, icon: 'alert' });
    if (gone(res) || res.error.code === 'folders_max') {
      await refresh();
      onClose();
    }
  };
  const formId = `${id}-form`;

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      noMax
      title={title}
      sub={t('files.fold.dlg_sub')}
      dirty={
        name !== (folder?.name ?? '') || where !== start || icon !== (folder?.icon ?? 'folder')
      }
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('files.fold.cancel')}
          </button>
          <button
            type="submit"
            form={formId}
            data-folder-save=""
            className={buttonClass('cta')}
            disabled={busy}
          >
            {t(folder ? 'files.fold.save' : 'files.fold.create')}
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-3">
        <Field
          id={`${id}-name`}
          label={t('files.fold.name')}
          required
          full
          hint={t('files.fold.name_hint')}
          error={error.name}
        >
          {(control) => (
            <input
              {...control}
              data-folder-name=""
              className={inputClass()}
              value={name}
              maxLength={FILE_FOLDER_NAME_MAX}
              autoComplete="off"
              // Прототип: поле в фокусе сразу после открытия окна.
              autoFocus
              onChange={(e) => {
                setName(e.target.value);
                setError({});
              }}
            />
          )}
        </Field>
        {showWhere ? (
          <Field
            id={`${id}-where`}
            label={t('files.fold.where')}
            full
            hint={t('files.fold.where_hint', { n: FILE_FOLDER_DEPTH_MAX })}
            error={error.where}
          >
            {(control) => (
              <select
                {...control}
                data-folder-where=""
                className={`${inputClass()} cursor-pointer`}
                value={where}
                onChange={(e) => {
                  setWhere(e.target.value);
                  setError({});
                }}
              >
                <option value="">{t('files.fold.where_top')}</option>
                {folderFlat(own).map(({ folder: f, level }) => (
                  <option
                    key={f.id}
                    value={f.id}
                    disabled={!!folderWhereProblem(own, folder?.id ?? null, f.id)}
                  >
                    {`${'\u00a0'.repeat(level * 3)}${f.name}`}
                  </option>
                ))}
              </select>
            )}
          </Field>
        ) : null}
        <Field id={`${id}-icon`} label={t('files.fold.icon')} full>
          <IconPick id={`${id}-icon`} value={icon} onChange={setIcon} />
        </Field>
      </form>
    </Modal>
  );
}

/**
 * Перенос своей папки в `parentId` (null — верхний уровень): причина отказа по дереву на экране или null
 * (прототип v214 `fdMoveSet`: уже здесь, своя подпапка, глубже 5, повтор названия там).
 */
function placeProblem(
  t: Translate,
  own: readonly FileFolder[],
  folder: FileFolder,
  parentId: string | null,
): string | null {
  if (folder.id === parentId) return t('files.fold.self');
  const where = folderWhereProblem(own, folder.id, parentId);
  if (where) return t(`err.${where}`);
  const taken = folderNameProblem(folder.name, {
    others: folderSiblingNames(own, parentId, folder.id),
    mains: mainNames(t),
    creating: false,
    top: !parentId,
  });
  return taken ? t(`err.${taken}`) : null;
}

/**
 * Окно «Переместить папку» (прототип v214 `fdMoveDlg`): «Свои папки — верхний уровень» и дерево своих
 * папок; недоступные — серым с причиной, где папка сейчас — подписано; «Переместить» — когда выбрано
 * другое место.
 */
function FolderPlaceDialog({
  folder,
  own,
  open,
  onClose,
  onPlace,
}: {
  folder: FileFolder;
  own: readonly FileFolder[];
  open: boolean;
  onClose: () => void;
  onPlace: (parentId: string | null) => Promise<void>;
}) {
  const t = useT();
  const id = useId();
  const now = folderParentOf(own, folder.id) ?? '';
  const [sel, setSel] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const option = (value: string, label: string, level: number, icon: IconName) => {
    const why =
      value === now
        ? null
        : value === folder.id
          ? t('files.fold.self')
          : placeProblem(t, own, folder, value || null);
    return (
      <label
        key={value || 'top'}
        data-place-fold={value || 'top'}
        style={{ paddingLeft: 10 + level * 18 }}
        className={`flex items-center gap-2.5 rounded-lg py-2 pr-2.5 ${why ? 'cursor-default opacity-55' : 'cursor-pointer hover:bg-hover'}`}
        title={why ?? undefined}
      >
        <input
          type="radio"
          name={`${id}-place`}
          className={CHECKBOX_CLASS}
          checked={sel === value}
          disabled={!!why}
          onChange={() => setSel(value)}
        />
        <Icon name={icon} size="sm" className="text-muted" />
        <span className="flex min-w-0 flex-col">
          <span className="text-[13.5px] [overflow-wrap:anywhere]">{label}</span>
          {why ? <Hint>{why}</Hint> : value === now ? <Hint>{t('files.fold.here')}</Hint> : null}
        </span>
      </label>
    );
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      noMax
      title={t('files.fold.move_title', { name: folder.name })}
      sub={t('files.fold.move_sub')}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('files.fold.cancel')}
          </button>
          <button
            type="button"
            data-place-ok=""
            className={buttonClass('cta')}
            disabled={sel === null || sel === now || busy}
            onClick={() => {
              if (sel === null) return;
              setBusy(true);
              void onPlace(sel || null).finally(() => setBusy(false));
            }}
          >
            <Icon name="folder" size="sm" />
            {t('files.move.ok')}
          </button>
        </>
      }
    >
      <div
        role="radiogroup"
        aria-label={t('files.fold.move_title', { name: folder.name })}
        className="flex max-h-[50vh] flex-col overflow-auto"
      >
        {option('', t('files.fold.move_top'), 0, 'folder')}
        {folderFlat(own).map(({ folder: f, level }) => option(f.id, f.name, level + 1, f.icon))}
      </div>
    </Modal>
  );
}

/** Файл для окна «Переместить в папку»: строка списка «Файлового менеджера» или вкладки карточки. */
export interface MoveFile {
  id: string;
  name: string;
  folder: FileFolderOf;
}

/**
 * Окно «Переместить в папку» (прототип v214 `fMoveDlg`): основная папка по источнику (у нескольких файлов
 * из разных основных — «Основные папки»), свои папки деревом со значками, «+ Новая папка» с правом
 * «Управлять папками» (внутри выбранной). Отмечено, где файлы стоят сейчас, если у всех одна папка;
 * «Переместить» — после выбора.
 */
export function FolderMoveDialog({
  files,
  open,
  onClose,
  onDone,
}: {
  files: readonly MoveFile[];
  open: boolean;
  onClose: () => void;
  onDone?: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useFilesRefresh();
  const id = useId();
  const folders = useQuery(fileFoldersQuery());
  const own = folders.data?.items ?? [];
  const canManage = folders.data?.canManage ?? false;
  const mains = [...new Set(files.map((f) => f.folder.main))];
  const first = files[0]?.folder.own?.id ?? '';
  const [sel, setSel] = useState<string | null>(
    files.every((f) => (f.folder.own?.id ?? '') === first) ? first : null,
  );
  const [busy, setBusy] = useState(false);
  const [create, setCreate] = useState<DialogSlot<string | null> | null>(null);
  const oneMain = mains.length === 1 ? mains[0]! : null;

  const move = async () => {
    if (sel === null) return;
    setBusy(true);
    let moved = 0;
    // Не больше 500 файлов одним запросом (`FILE_MOVE_MAX`): отмеченных больше — частями.
    for (let i = 0; i < files.length; i += FILE_MOVE_MAX) {
      const ids = files.slice(i, i + FILE_MOVE_MAX).map((f) => f.id);
      const res = await callApi(() =>
        api.api.files.move.$post({ json: { ids, folderId: sel || null } }),
      );
      if (!res.ok) {
        setBusy(false);
        toast(errorText(res.error), { bad: true, icon: 'alert' });
        await refresh();
        if (gone(res)) onClose();
        return;
      }
      moved += FileMoved.parse(res.data).moved;
    }
    setBusy(false);
    await refresh();
    onClose();
    const name = sel
      ? folderPath(own, sel)
      : oneMain
        ? mainFolderName(t, oneMain)
        : t('files.move.mains_name');
    toast(
      moved
        ? files.length > 1
          ? t('files.move.done_n', { name, n: moved })
          : t('files.move.done_one', { name })
        : t('files.move.same'),
      { icon: 'folder' },
    );
    onDone?.();
  };

  const option = (value: string, label: string, sub: string, icon: IconName, level = 0) => (
    <label
      key={value || 'main'}
      style={level ? { paddingLeft: 10 + level * 18 } : undefined}
      className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 hover:bg-hover"
    >
      <input
        type="radio"
        name={`${id}-fold`}
        data-move-fold={value || 'main'}
        className={CHECKBOX_CLASS}
        checked={sel === value}
        onChange={() => setSel(value)}
      />
      <Icon name={icon} size="sm" className="text-muted" />
      <span className="flex min-w-0 flex-col">
        <span className="text-[13.5px] [overflow-wrap:anywhere]">{label}</span>
        {sub ? <Hint>{sub}</Hint> : null}
      </span>
    </label>
  );

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        kind="form"
        noMax
        title={
          files.length > 1
            ? t('files.move.title_n', {
                files: t(`files.count.${pluralForm(files.length)}`, { n: files.length }),
              })
            : t('files.move.title')
        }
        sub={files.length === 1 ? files[0]!.name : undefined}
        footer={
          <>
            <button type="button" className={buttonClass('ghost')} onClick={onClose}>
              {t('files.fold.cancel')}
            </button>
            <button
              type="button"
              data-move-ok=""
              className={buttonClass('cta')}
              disabled={sel === null || busy}
              onClick={() => void move()}
            >
              <Icon name="folder" size="sm" />
              {t('files.move.ok')}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-2">
          <div
            role="radiogroup"
            aria-label={t('files.move.title')}
            className="flex max-h-[50vh] flex-col overflow-auto"
          >
            {option(
              '',
              oneMain ? mainFolderName(t, oneMain) : t('files.move.mains'),
              t(oneMain ? 'files.move.main_one' : 'files.move.main_many'),
              oneMain ? folderIcon(oneMain) : 'folder',
            )}
            {folderFlat(own).map(({ folder: f, level }) =>
              option(f.id, f.name, level ? '' : t('files.move.own'), f.icon, level),
            )}
          </div>
          {canManage ? (
            <button
              type="button"
              data-move-new=""
              className={`${buttonClass('ghost', 'sm')} self-start`}
              onClick={() => setCreate(openSlot(sel || null))}
            >
              <Icon name="plus" size="sm" />
              {t('files.move.new')}
            </button>
          ) : own.length ? null : (
            <Hint>{t('files.move.no_own')}</Hint>
          )}
          <Hint>{t('files.move.hint')}</Hint>
        </div>
      </Modal>
      {create ? (
        <FolderEditDialog
          key={`fold-new-${create.n}`}
          folder={null}
          parent={create.data}
          own={own}
          open={create.open}
          onClose={() => setCreate(closeSlot)}
          onSaved={(f) => setSel(f.id)}
        />
      ) : null}
    </>
  );
}

type FolderDialog =
  | {
      act: 'edit';
      folder: FileFolder | null;
      parent?: string | null;
      then?: (f: FileFolder) => void;
    }
  | { act: 'place'; folder: FileFolder }
  | { act: 'delete'; folder: FileFolder; files: number; kids: number }
  | { act: 'move'; files: readonly MoveFile[]; then?: () => void };

/**
 * Действия с папками и окна к ним: «+ Папка», «Создать подпапку», «Изменить», «Переместить» (окном и
 * перетаскиванием), «Удалить», «Переместить в папку» у файлов. `dialogs` — в разметку экрана.
 */
export function useFolderActions() {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useFilesRefresh();
  const folders = useQuery(fileFoldersQuery());
  const own = folders.data?.items ?? [];
  const [slot, setSlot] = useState<DialogSlot<FolderDialog> | null>(null);
  const [deleting, setDeleting] = useState(false);

  /** «+ Папка» (прототип `fdEditDlg(null)`): своих уже 50 — сразу сообщение, окно не открывается. */
  const create = (then?: (f: FileFolder) => void, parent: string | null = null) => {
    if (own.length >= FILE_FOLDERS_MAX)
      return toast(t('err.folders_max'), { bad: true, icon: 'alert' });
    setSlot(openSlot<FolderDialog>({ act: 'edit', folder: null, parent, then }));
  };
  const rename = (folder: FileFolder) => setSlot(openSlot<FolderDialog>({ act: 'edit', folder }));
  const placeDialog = (folder: FileFolder) =>
    setSlot(openSlot<FolderDialog>({ act: 'place', folder }));
  const remove = (folder: FileFolder, files: number) =>
    setSlot(
      openSlot<FolderDialog>({
        act: 'delete',
        folder,
        files,
        kids: own.filter((f) => folderParentOf(own, f.id) === folder.id).length,
      }),
    );
  const move = (files: readonly MoveFile[], then?: () => void) => {
    if (files.length) setSlot(openSlot<FolderDialog>({ act: 'move', files, then }));
  };

  /**
   * Перенести папку со всеми подпапками и файлами (окно «Переместить папку» и перетаскивание; прототип
   * v214 `fdMoveSet`): отказ по дереву — сообщением, без запроса; ответ — перенесено ли.
   */
  const place = async (folder: FileFolder, parentId: string | null): Promise<boolean> => {
    const problem = placeProblem(t, own, folder, parentId);
    if (problem) {
      toast(problem, { bad: true, icon: 'alert' });
      return false;
    }
    const res = await callApi(() =>
      api.api.files.folders[':id'].$put({
        param: { id: folder.id },
        json: { name: folder.name, parentId, version: folder.version },
      }),
    );
    await refresh();
    if (!res.ok) {
      toast(errorText(res.error), { bad: true, icon: 'alert' });
      return false;
    }
    toast(
      t('files.fold.moved', { name: parentId ? folderPath(own, parentId) : t('files.fold.own') }),
      { icon: 'folder' },
    );
    return true;
  };

  const confirmDelete = async (folder: FileFolder, after?: () => void) => {
    setDeleting(true);
    const res = await callApi(() =>
      api.api.files.folders[':id'].$delete({
        param: { id: folder.id },
        query: { version: String(folder.version) },
      }),
    );
    setDeleting(false);
    setSlot(closeSlot);
    await refresh();
    if (!res.ok) return toast(errorText(res.error), { bad: true, icon: 'alert' });
    toast(t('files.fold.deleted'), { icon: 'trash' });
    after?.();
  };

  /** Текст подтверждения удаления (прототип v214 `fdDel`): куда перейдут подпапки и файлы. */
  const deleteText = (folder: FileFolder, files: number, kids: number) => {
    if (!files && !kids) return t('files.fold.del_empty');
    const parent = folderParentOf(own, folder.id);
    const dest = parent
      ? t('files.fold.del_to', { name: folderPath(own, parent) })
      : kids && files
        ? t('files.fold.del_up_both')
        : kids
          ? t('files.fold.del_up')
          : t('files.fold.del_mains');
    return t('files.fold.del_text', { kids, n: files, dest });
  };

  /** `onDeleted(id, parent)` — открытая удалённая папка уступает место папке уровнем выше. */
  const dialogs = (onDeleted?: (id: string, parent: string | null) => void): ReactNode => {
    if (!slot) return null;
    const close = () => setSlot(closeSlot);
    const d = slot.data;
    if (d.act === 'edit')
      return (
        <FolderEditDialog
          key={`fold-${slot.n}`}
          folder={d.folder}
          parent={d.parent}
          own={own}
          open={slot.open}
          onClose={close}
          onSaved={d.then}
        />
      );
    if (d.act === 'place')
      return (
        <FolderPlaceDialog
          key={`fold-place-${slot.n}`}
          folder={d.folder}
          own={own}
          open={slot.open}
          onClose={close}
          onPlace={async (parentId) => {
            if (await place(d.folder, parentId)) close();
          }}
        />
      );
    if (d.act === 'move')
      return (
        <FolderMoveDialog
          key={`move-${slot.n}`}
          files={d.files}
          open={slot.open}
          onClose={close}
          onDone={d.then}
        />
      );
    const parent = folderParentOf(own, d.folder.id);
    return (
      <ConfirmDialog
        key={`fold-del-${slot.n}`}
        open={slot.open}
        onClose={close}
        danger
        title={t('files.fold.del_title', { name: d.folder.name })}
        text={deleteText(d.folder, d.files, d.kids)}
        ok={t('files.fold.delete')}
        onConfirm={() => {
          if (!deleting) void confirmDelete(d.folder, () => onDeleted?.(d.folder.id, parent));
        }}
      />
    );
  };

  return {
    own,
    data: folders.data,
    create,
    rename,
    place,
    placeDialog,
    remove,
    move,
    dialogs,
  };
}

export type FolderActions = ReturnType<typeof useFolderActions>;

/**
 * Пункты меню своей папки (прототип v214 `fdMenuItems`): «Открыть», при праве «Управлять папками» —
 * «Создать подпапку» (серым, если глубже 5 или папок уже 50), «Изменить», «Переместить», «Удалить».
 */
function folderMenuItems(
  t: Translate,
  actions: FolderActions,
  folder: FileFolder,
  files: number,
  onPick: (key: string) => void,
): ActionEntry[] {
  const own = actions.own;
  const open: ActionEntry = {
    id: 'open',
    label: t('files.fold.open'),
    icon: 'folder',
    run: () => onPick(ownKey(folder.id)),
  };
  if (!actions.data?.canManage) return [open];
  const deep = folderWhereProblem(own, null, folder.id);
  const full = own.length >= FILE_FOLDERS_MAX;
  return [
    open,
    {
      id: 'sub',
      label: t('files.fold.sub_new'),
      icon: 'plus',
      disabled: full || !!deep,
      reason: full ? t('err.folders_max') : deep ? t(`err.${deep}`) : undefined,
      run: () => actions.create((f) => onPick(ownKey(f.id)), folder.id),
    },
    {
      id: 'rename',
      label: t('files.fold.rename'),
      sub: t('files.fold.rename_sub'),
      icon: 'edit',
      run: () => actions.rename(folder),
    },
    {
      id: 'place',
      label: t('files.fold.move'),
      icon: 'right',
      run: () => actions.placeDialog(folder),
    },
    { id: 'sep', separator: true },
    {
      id: 'delete',
      label: t('files.fold.del_menu'),
      icon: 'trash',
      danger: true,
      run: () => actions.remove(folder, files),
    },
  ];
}

const expandedKey = (userId: string | null) => `bu.files.fold.open.${userId ?? ''}`;

function readExpanded(key: string): ReadonlySet<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(key) ?? '[]');
    return new Set(Array.isArray(value) ? value.filter((x) => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

/**
 * Раскрытые ветки дерева (мини П1: «запоминаются у пользователя»; прототип v214 `FD_EXP`, `fdExp`) — на
 * этом устройстве у каждого пользователя.
 */
function useExpanded(
  userId: string | null,
): [ReadonlySet<string>, (id: string) => void, (ids: string[]) => void] {
  const key = expandedKey(userId);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => readExpanded(key));
  const save = useCallback(
    (next: ReadonlySet<string>) => {
      setOpen(next);
      try {
        window.localStorage.setItem(key, JSON.stringify([...next]));
      } catch {
        // Хранилище браузера недоступно — ветки помнятся до ухода со страницы.
      }
    },
    [key],
  );
  const toggle = (id: string) => {
    const next = new Set(open);
    if (!next.delete(id)) next.add(id);
    save(next);
  };
  const ensure = useCallback(
    (ids: string[]) => {
      setOpen((cur) => {
        if (ids.every((x) => cur.has(x))) return cur;
        const next = new Set([...cur, ...ids]);
        try {
          window.localStorage.setItem(key, JSON.stringify([...next]));
        } catch {
          // см. выше
        }
        return next;
      });
    },
    [key],
  );
  return [open, toggle, ensure];
}

/** Строка панели папок: папка с числом, у своей — стрелка ветки, отступ уровня и «…» меню. */
function PanelItem({
  folderKey,
  label,
  title,
  icon,
  count,
  on,
  onPick,
  menu,
  tree,
}: {
  folderKey: string;
  label: string;
  title?: string;
  icon: IconName;
  count: number;
  on: boolean;
  onPick: () => void;
  menu?: (anchor: HTMLElement) => void;
  /** Своя папка в дереве: уровень, подпапки, раскрыта ли, перетаскивание. */
  tree?: {
    level: number;
    kids: boolean;
    open: boolean;
    onToggle: () => void;
    onContext: (place: MenuPlace) => void;
    drag?: {
      dragging: boolean;
      over: boolean;
      onStart: (e: DragEvent) => void;
      onOver: (e: DragEvent) => void;
      onLeave: () => void;
      onDrop: (e: DragEvent) => void;
      onEnd: () => void;
    };
  };
}) {
  const t = useT();
  const drag = tree?.drag;
  return (
    <div
      data-fold-item={folderKey}
      data-fold-level={tree ? tree.level : undefined}
      data-fold-icon={icon}
      draggable={drag ? true : undefined}
      onDragStart={drag?.onStart}
      onDragOver={drag?.onOver}
      onDragLeave={drag?.onLeave}
      onDrop={drag?.onDrop}
      onDragEnd={drag?.onEnd}
      onContextMenu={
        tree
          ? (e) => {
              e.preventDefault();
              tree.onContext({ x: e.clientX, y: e.clientY });
            }
          : undefined
      }
      style={tree?.level ? { paddingLeft: tree.level * 14 } : undefined}
      className={`flex items-center gap-0.5 rounded-lg max-md:flex-none max-md:border max-md:border-line max-md:!pl-0 ${on ? 'bg-sel' : ''} ${tree?.level ? 'max-md:hidden' : ''} ${drag?.dragging ? 'opacity-50' : ''} ${drag?.over ? 'bg-sel outline-2 -outline-offset-2 outline-accent outline-dashed' : ''}`}
    >
      {tree ? (
        tree.kids ? (
          <button
            type="button"
            data-fold-toggle={folderKey}
            aria-expanded={tree.open}
            aria-label={t(tree.open ? 'files.fold.collapse' : 'files.fold.expand')}
            className="inline-flex h-7 w-5 flex-none cursor-pointer items-center justify-center rounded-md text-muted hover:bg-hover hover:text-ink max-md:hidden"
            onClick={tree.onToggle}
          >
            <Icon name={tree.open ? 'down' : 'right'} size="sm" />
          </button>
        ) : (
          <span className="w-5 flex-none max-md:hidden" />
        )
      ) : null}
      <button
        type="button"
        data-fold={folderKey || 'all'}
        aria-pressed={on}
        title={title ?? label}
        onClick={onPick}
        className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg py-[7px] text-left text-[13.5px] hover:bg-hover max-md:px-2.5 max-md:py-1.5 ${tree ? 'pr-2 pl-1' : 'px-2'} ${drag ? 'cursor-grab' : 'cursor-pointer'} ${on ? 'font-semibold text-accent' : ''}`}
      >
        <Icon name={icon} size="sm" />
        <span className="flex-1 truncate max-md:max-w-[170px]">{label}</span>
        <b className="text-xs font-semibold text-muted">{count}</b>
      </button>
      {menu ? (
        <button
          type="button"
          data-fold-menu={folderKey}
          className={iconButtonClass('sm')}
          aria-label={t('files.fold.menu', { name: label })}
          title={t('files.fold.menu_title')}
          onClick={(e) => menu(e.currentTarget)}
        >
          <Icon name="more" size="sm" />
        </button>
      ) : null}
    </div>
  );
}

/**
 * Панель папок «Файлового менеджера» (прототип v214 `fdSideHtml`, `fdSideBind`, css `.fd-side`): «Все
 * файлы», основные папки, где есть файлы, «Свои папки» деревом (стрелка — свернуть или развернуть,
 * «…» и правая кнопка — меню папки) и «+ Папка» (в открытой своей папке — подпапка). На ПК с правом
 * «Управлять папками» свою папку можно перетащить на другую или на «Свои папки» — подсвечивается, куда
 * можно положить. На телефоне — строка плашек верхнего уровня с прокруткой (вложенные — плитками над
 * списком).
 */
export function FolderPanel({
  current,
  onPick,
  actions,
  userId,
}: {
  current: string;
  onPick: (key: string) => void;
  actions: FolderActions;
  /** Чьи раскрытые ветки помнить на этом устройстве (`useShell().userId`). */
  userId: string | null;
}) {
  const t = useT();
  const phone = useMediaQuery(PHONE_QUERY);
  const [menu, setMenu] = useState<{ place: MenuPlace; folder: FileFolder } | null>(null);
  const [expanded, toggle, ensure] = useExpanded(userId);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const data = actions.data;
  const own = actions.own;
  const openId = ownFolderId(current);
  // Открытая своя папка видна в дереве: ветки над ней раскрыты (прототип `renderFiles`).
  const chain = openId && own.some((f) => f.id === openId) ? folderChain(own, openId) : [];
  const ancestors = chain.slice(0, -1).map((f) => f.id);
  const ancestorsKey = ancestors.join(',');
  useEffect(() => {
    if (ancestorsKey) ensure(ancestorsKey.split(','));
  }, [ancestorsKey, ensure]);
  if (!data) return null;
  const count = (key: string) => data.counts[key] ?? 0;
  const canManage = data.canManage;
  const canDrag = canManage && !phone;
  const head = 'px-2 pt-2 pb-1 text-[11.5px] font-semibold tracking-[.04em] text-muted uppercase';
  const dragged = drag ? own.find((f) => f.id === drag) : undefined;
  /** Можно ли положить перетаскиваемую папку сюда ('' — верхний уровень). */
  const dropOk = (target: string) =>
    !!dragged &&
    target !== dragged.id &&
    (folderParentOf(own, dragged.id) ?? '') !== target &&
    !placeProblem(t, own, dragged, target || null);
  const dropHandlers = (target: string) => ({
    onOver: (e: DragEvent) => {
      if (!dropOk(target)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setOver(target);
    },
    onLeave: () => setOver((cur) => (cur === target ? null : cur)),
    onDrop: (e: DragEvent) => {
      const folder = dragged;
      setDrag(null);
      setOver(null);
      if (!folder || !dropOk(target)) return;
      e.preventDefault();
      void actions.place(folder, target || null);
    },
  });
  const rows = (parentId: string | null, level: number): ReactNode[] =>
    own
      .filter((f) => folderParentOf(own, f.id) === parentId)
      .flatMap((f) => {
        const key = ownKey(f.id);
        const kids = own.some((x) => folderParentOf(own, x.id) === f.id);
        const isOpen = expanded.has(f.id);
        const item = (
          <PanelItem
            key={key}
            folderKey={key}
            label={f.name}
            title={folderPath(own, f.id)}
            icon={f.icon}
            count={folderTotal(own, data.counts, f.id)}
            on={current === key}
            onPick={() => onPick(key)}
            menu={(anchor) => setMenu({ place: { anchor }, folder: f })}
            tree={{
              level,
              kids,
              open: isOpen,
              onToggle: () => toggle(f.id),
              onContext: (place) => setMenu({ place, folder: f }),
              drag: canDrag
                ? {
                    dragging: drag === f.id,
                    over: over === f.id,
                    onStart: (e) => {
                      setDrag(f.id);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', `fd:${f.id}`);
                    },
                    ...dropHandlers(f.id),
                    onEnd: () => {
                      setDrag(null);
                      setOver(null);
                    },
                  }
                : undefined,
            }}
          />
        );
        return kids && isOpen ? [item, ...rows(f.id, level + 1)] : [item];
      });
  const root = canDrag ? dropHandlers('') : null;

  return (
    <nav
      aria-label={t('files.fold.panel')}
      data-fold-panel=""
      className="sticky top-2 flex flex-col gap-0.5 rounded-xl border border-line bg-raised p-2 max-md:static max-md:flex-row max-md:items-center max-md:gap-1.5 max-md:overflow-x-auto max-md:p-1.5 max-md:[scrollbar-width:none]"
    >
      <div className={`${head} max-md:hidden`}>{t('files.fold.panel')}</div>
      <PanelItem
        folderKey=""
        label={t('files.fold.all')}
        icon="folder"
        count={data.total}
        on={current === ''}
        onPick={() => onPick('')}
      />
      {FILE_MAIN_FOLDERS.filter((k) => count(k)).map((k) => (
        <PanelItem
          key={k}
          folderKey={k}
          label={mainFolderName(t, k)}
          icon={folderIcon(k)}
          count={count(k)}
          on={current === k}
          onPick={() => onPick(k)}
        />
      ))}
      <div
        data-fold-root=""
        onDragOver={root?.onOver}
        onDragLeave={root?.onLeave}
        onDrop={root?.onDrop}
        className={`${head} rounded-lg max-md:hidden ${over === '' ? 'bg-sel outline-2 -outline-offset-2 outline-accent outline-dashed' : ''}`}
      >
        {t('files.fold.own')}
      </div>
      {own.length ? (
        rows(null, 0)
      ) : (
        <span className="px-2 pt-0.5 pb-1 text-[13px] text-faint max-md:hidden">
          {t('files.fold.none')}
        </span>
      )}
      {canManage ? (
        <button
          type="button"
          data-fold-add=""
          className={`${buttonClass('ghost', 'sm')} mx-1 mt-1.5 mb-0.5 self-start max-md:m-0 max-md:flex-none`}
          onClick={() => actions.create((f) => onPick(ownKey(f.id)), openId)}
        >
          <Icon name="plus" size="sm" />
          {t('files.fold.add')}
        </button>
      ) : null}
      {menu ? (
        <ActionMenu
          items={folderMenuItems(t, actions, menu.folder, count(ownKey(menu.folder.id)), onPick)}
          place={menu.place}
          label={t('files.fold.menu', { name: menu.folder.name })}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </nav>
  );
}

/**
 * Над списком открытой папки (прототип v214 `fdCurHtml`): у основной — значок, название и пояснение; у
 * своей — путь «Все файлы › Договоры › 2026» (звено открывает папку) и плитки подпапок с числом файлов
 * (вместе с вложенными) и подпапок, при праве — плитка «+ Подпапка». Правая кнопка по плитке — меню папки.
 */
export function FolderCurrent({
  current,
  onPick,
  actions,
}: {
  current: string;
  onPick: (key: string) => void;
  actions: FolderActions;
}) {
  const t = useT();
  const [menu, setMenu] = useState<{ place: MenuPlace; folder: FileFolder } | null>(null);
  const own = actions.own;
  const counts = actions.data?.counts ?? {};
  if (!current) return null;
  if (isFileMainFolder(current)) {
    return (
      <div data-fold-current={current} className="flex flex-wrap items-center gap-2">
        <Icon name={folderIcon(current)} size="sm" />
        <b className="font-semibold">{mainFolderName(t, current)}</b>
        <Hint>{t('files.fold.cur_main')}</Hint>
      </div>
    );
  }
  const id = ownFolderId(current)!;
  if (!own.some((f) => f.id === id)) return null;
  const chain = folderChain(own, id);
  const kids = own.filter((f) => folderParentOf(own, f.id) === id);
  const canAdd =
    !!actions.data?.canManage &&
    !folderWhereProblem(own, null, id) &&
    own.length < FILE_FOLDERS_MAX;
  const tile =
    'grid grid-cols-[auto_minmax(0,1fr)] grid-rows-[auto_auto] items-center gap-x-2.5 rounded-lg border px-3 py-2.5 text-left cursor-pointer';
  return (
    <>
      <div data-fold-current={current} className="flex flex-wrap items-center gap-2">
        <nav
          aria-label={t('files.fold.path')}
          data-fold-path=""
          className="flex flex-wrap items-center gap-1.5 text-sm"
        >
          <button
            type="button"
            data-fold-crumb="all"
            className="inline-flex cursor-pointer items-center gap-1 text-accent hover:underline"
            onClick={() => onPick('')}
          >
            <Icon name="folder" size="sm" />
            {t('files.fold.all')}
          </button>
          {chain.map((f, i) => (
            <span key={f.id} className="inline-flex items-center gap-1.5">
              <span className="text-faint">›</span>
              {i === chain.length - 1 ? (
                <b className="inline-flex items-center gap-1.5 font-semibold">
                  <Icon name={f.icon} size="sm" />
                  {f.name}
                </b>
              ) : (
                <button
                  type="button"
                  data-fold-crumb={ownKey(f.id)}
                  className="cursor-pointer text-accent hover:underline"
                  onClick={() => onPick(ownKey(f.id))}
                >
                  {f.name}
                </button>
              )}
            </span>
          ))}
        </nav>
      </div>
      {kids.length || canAdd ? (
        <div
          role="list"
          aria-label={t('files.fold.subs')}
          data-fold-tiles=""
          className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-2 max-md:grid-cols-2"
        >
          {kids.map((f) => {
            const files = folderTotal(own, counts, f.id);
            const sub = own.filter((x) => folderParentOf(own, x.id) === f.id).length;
            return (
              <button
                key={f.id}
                type="button"
                role="listitem"
                data-fold-tile={ownKey(f.id)}
                data-fold-icon={f.icon}
                title={t('files.fold.tile_title', { name: f.name })}
                className={`${tile} border-line bg-raised hover:border-accent hover:bg-hover`}
                onClick={() => onPick(ownKey(f.id))}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenu({ place: { x: e.clientX, y: e.clientY }, folder: f });
                }}
              >
                <Icon name={f.icon} className="row-span-2 size-[22px] text-accent" />
                <span className="truncate text-[13.5px] font-semibold">{f.name}</span>
                <span className="text-xs text-muted">
                  {t(`files.count.${pluralForm(files)}`, { n: files })}
                  {sub ? ` · ${t(`files.fold.count.${pluralForm(sub)}`, { n: sub })}` : ''}
                </span>
              </button>
            );
          })}
          {canAdd ? (
            <button
              type="button"
              data-fold-tile-add=""
              className={`${tile} border-dashed border-line text-muted hover:bg-hover`}
              onClick={() => actions.create((f) => onPick(ownKey(f.id)), id)}
            >
              <Icon name="plus" className="row-span-2 size-[22px]" />
              <span className="truncate text-[13.5px] font-semibold">
                {t('files.fold.tile_add')}
              </span>
            </button>
          ) : null}
        </div>
      ) : null}
      {menu ? (
        <ActionMenu
          items={folderMenuItems(
            t,
            actions,
            menu.folder,
            counts[ownKey(menu.folder.id)] ?? 0,
            onPick,
          )}
          place={menu.place}
          label={t('files.fold.menu', { name: menu.folder.name })}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </>
  );
}

/**
 * Плашки папок над файлами контрагента (вкладка «Файлы» карточки; прототип v214 `fdChipsHtml`): «Все» и
 * папки, где есть его файлы, — основные, потом свои по дереву, названные путём и со своим значком;
 * плашек нет, если папка всего одна.
 */
export function FolderChips({
  files,
  own,
  current,
  onPick,
}: {
  files: readonly { folder: FileFolderOf }[];
  own: readonly FileFolder[];
  current: string;
  onPick: (key: string) => void;
}) {
  const t = useT();
  const keys = files.map(folderKeyOf);
  const count = (key: string) => keys.filter((k) => k === key).length;
  // Свои папки — по дереву организации; папка, которой нет в списке (только что создана), — в конце.
  const ownIds = [
    ...folderFlat(own).map((x) => x.folder.id),
    ...files.flatMap((f) => (f.folder.own ? [f.folder.own.id] : [])),
  ];
  const ownNames = new Map(
    files.flatMap((f) => (f.folder.own ? [[f.folder.own.id, f.folder.own.name] as const] : [])),
  );
  const shown = [
    ...FILE_MAIN_FOLDERS.filter((k) => count(k)).map((k) => ({
      key: k as string,
      label: mainFolderName(t, k),
      icon: null as IconName | null,
    })),
    ...[...new Set(ownIds)]
      .map(ownKey)
      .filter((key) => count(key))
      .map((key) => {
        const id = key.slice(OWN_FOLDER_PREFIX.length);
        return { key, label: ownNames.get(id) ?? '', icon: folderIcon(key, own) };
      }),
  ];
  if (shown.length < 2 && !current) return null;
  const chip = (key: string, label: string, icon: IconName | null) => {
    const on = current === key;
    return (
      <button
        key={key || 'all'}
        type="button"
        data-cp-fold={key || 'all'}
        aria-pressed={on}
        onClick={() => onPick(key)}
        className={`inline-flex flex-none cursor-pointer items-center gap-1.5 rounded-full border px-[11px] py-1 text-[12.5px] font-[550] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${on ? 'border-transparent bg-accent text-on-accent shadow-cta' : 'border-line bg-raised text-muted'}`}
      >
        {icon ? <Icon name={icon} size="sm" /> : null}
        {label}
      </button>
    );
  };
  return (
    <div
      role="group"
      aria-label={t('files.fold.panel')}
      data-cp-folds=""
      className="flex flex-wrap gap-1.5 max-md:flex-nowrap max-md:overflow-x-auto max-md:[scrollbar-width:none]"
    >
      {chip('', t('files.fold.chip_all', { n: files.length }), null)}
      {shown.map((c) =>
        chip(c.key, t('files.fold.chip', { name: c.label, n: count(c.key) }), c.icon),
      )}
    </div>
  );
}
