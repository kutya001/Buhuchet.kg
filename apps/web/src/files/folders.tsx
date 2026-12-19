'use client';

import {
  cleanFolderName,
  FILE_FOLDER_NAME_MAX,
  FILE_FOLDERS_MAX,
  FILE_MAIN_FOLDER_ICONS,
  FILE_MAIN_FOLDERS,
  fileFolderKey,
  folderNameProblem,
  isFileMainFolder,
  OWN_FOLDER_PREFIX,
  pluralForm,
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
  useToast,
  type ActionEntry,
  type IconName,
} from '@buhuchet/ui';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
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

/** Название папки файла: своя — её название, иначе основная из словаря (прототип `fdKeyName`). */
export const folderOfName = (t: Translate, folder: FileFolderOf) =>
  folder.own?.name ?? mainFolderName(t, folder.main);

/** Название папки по ключу; своей папки уже нет — пусто. */
export function folderKeyName(t: Translate, key: string, own: readonly FileFolder[]): string {
  if (isFileMainFolder(key)) return mainFolderName(t, key);
  const id = key.slice(OWN_FOLDER_PREFIX.length);
  return own.find((f) => f.id === id)?.name ?? '';
}

export const folderIcon = (key: string): IconName =>
  isFileMainFolder(key) ? (FILE_MAIN_FOLDER_ICONS[key] as IconName) : 'folder';

/** Ключ открытой своей папки → её номер (загрузка в открытую папку, прототип `uploadDlg(c0, FD_OPEN)`). */
export const ownFolderId = (key: string): string | null =>
  key.startsWith(OWN_FOLDER_PREFIX) ? key.slice(OWN_FOLDER_PREFIX.length) : null;

const NAME_CODES = new Set(['folder_name_empty', 'folder_name_long', 'folder_name_taken']);

/** Ответ «папку удалили» или «папку изменил другой» — перечитать и закрыть окно с сообщением. */
const gone = (res: ApiResult<unknown>) => !res.ok && (res.status === 404 || res.status === 409);

/**
 * Окно «Новая папка» / «Переименовать папку» (прототип `fdEditDlg`): одно поле, до 60 знаков, без
 * повторов со своими и основными папками; Enter — сохранить. `onSaved` — папка после сохранения.
 */
export function FolderEditDialog({
  folder,
  own,
  open,
  onClose,
  onSaved,
}: {
  /** Переименовать эту папку; null — новая папка. */
  folder: FileFolder | null;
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
  const [name, setName] = useState(folder?.name ?? '');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const clean = cleanFolderName(name);
    const problem = folderNameProblem(clean, {
      others: own.filter((f) => f.id !== folder?.id).map((f) => f.name),
      mains: FILE_MAIN_FOLDERS.map((k) => mainFolderName(t, k)),
      creating: !folder,
    });
    if (problem) return setError(t(`err.${problem}`));
    if (folder && clean === folder.name) return onClose();
    setBusy(true);
    const res = await callApi(() =>
      folder
        ? api.api.files.folders[':id'].$put({
            param: { id: folder.id },
            json: { name: clean, version: folder.version },
          })
        : api.api.files.folders.$post({ json: { name: clean } }),
    );
    setBusy(false);
    if (res.ok) {
      await refresh();
      onClose();
      toast(t(folder ? 'files.fold.renamed' : 'files.fold.created'), { icon: 'folder' });
      onSaved?.(FileFolder.parse(res.data));
      return;
    }
    if (NAME_CODES.has(res.error.code)) return setError(errorText(res.error));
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
      title={t(folder ? 'files.fold.rename_title' : 'files.fold.new')}
      sub={t('files.fold.dlg_sub')}
      dirty={name !== (folder?.name ?? '')}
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
      <form id={formId} onSubmit={(e) => void submit(e)} noValidate>
        <Field
          id={`${id}-name`}
          label={t('files.fold.name')}
          required
          full
          hint={t('files.fold.name_hint')}
          error={error}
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
                setError(undefined);
              }}
            />
          )}
        </Field>
      </form>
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
 * Окно «Переместить в папку» (прототип `fMoveDlg`): основная папка по источнику (у нескольких файлов
 * из разных основных — «Основные папки»), свои папки, «+ Новая папка» с правом «Управлять папками».
 * Отмечено, где файлы стоят сейчас, если у всех одна папка; «Переместить» — после выбора.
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
  const [create, setCreate] = useState<DialogSlot<null> | null>(null);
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
      ? (own.find((f) => f.id === sel)?.name ?? '')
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

  const option = (value: string, label: string, sub: string, icon: IconName) => (
    <label
      key={value || 'main'}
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
        <Hint>{sub}</Hint>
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
            {own.map((f) => option(f.id, f.name, t('files.move.own'), 'folder'))}
          </div>
          {canManage ? (
            <button
              type="button"
              data-move-new=""
              className={`${buttonClass('ghost', 'sm')} self-start`}
              onClick={() => setCreate(openSlot(null))}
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
  | { act: 'edit'; folder: FileFolder | null; then?: (f: FileFolder) => void }
  | { act: 'delete'; folder: FileFolder; files: number }
  | { act: 'move'; files: readonly MoveFile[]; then?: () => void };

/**
 * Действия с папками и окна к ним: «+ Папка», «Переименовать», «Удалить папку», «Переместить в папку».
 * `dialogs` — в разметку экрана.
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
  const create = (then?: (f: FileFolder) => void) => {
    if (own.length >= FILE_FOLDERS_MAX)
      return toast(t('err.folders_max'), { bad: true, icon: 'alert' });
    setSlot(openSlot<FolderDialog>({ act: 'edit', folder: null, then }));
  };
  const rename = (folder: FileFolder) => setSlot(openSlot<FolderDialog>({ act: 'edit', folder }));
  const remove = (folder: FileFolder, files: number) =>
    setSlot(openSlot<FolderDialog>({ act: 'delete', folder, files }));
  const move = (files: readonly MoveFile[], then?: () => void) => {
    if (files.length) setSlot(openSlot<FolderDialog>({ act: 'move', files, then }));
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

  const dialogs = (onDeleted?: (id: string) => void): ReactNode => {
    if (!slot) return null;
    const close = () => setSlot(closeSlot);
    const d = slot.data;
    if (d.act === 'edit')
      return (
        <FolderEditDialog
          key={`fold-${slot.n}`}
          folder={d.folder}
          own={own}
          open={slot.open}
          onClose={close}
          onSaved={d.then}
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
    return (
      <ConfirmDialog
        key={`fold-del-${slot.n}`}
        open={slot.open}
        onClose={close}
        danger
        title={t('files.fold.del_title', { name: d.folder.name })}
        text={d.files ? t('files.fold.del_text', { n: d.files }) : t('files.fold.del_empty')}
        ok={t('files.fold.delete')}
        onConfirm={() => {
          if (!deleting) void confirmDelete(d.folder, () => onDeleted?.(d.folder.id));
        }}
      />
    );
  };

  return { own, data: folders.data, create, rename, remove, move, dialogs };
}

/** Строка панели папок: папка с числом, у своей при праве — «…» «Переименовать или удалить». */
function PanelItem({
  folderKey,
  label,
  icon,
  count,
  on,
  onPick,
  menu,
}: {
  folderKey: string;
  label: string;
  icon: IconName;
  count: number;
  on: boolean;
  onPick: () => void;
  menu?: (anchor: HTMLElement) => void;
}) {
  const t = useT();
  return (
    <div
      data-fold-item={folderKey}
      className={`flex items-center gap-0.5 rounded-lg max-md:flex-none max-md:border max-md:border-line ${on ? 'bg-sel' : ''}`}
    >
      <button
        type="button"
        data-fold={folderKey || 'all'}
        aria-pressed={on}
        title={label}
        onClick={onPick}
        className={`flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg px-2 py-[7px] text-left text-[13.5px] hover:bg-hover max-md:px-2.5 max-md:py-1.5 ${on ? 'font-semibold text-accent' : ''}`}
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
 * Панель папок «Файлового менеджера» (прототип `fdSideHtml`, css `.fd-side`): «Все файлы», основные
 * папки, где есть файлы, «Свои папки» («…» — «Переименовать» и «Удалить папку» при праве «Управлять
 * папками») и «+ Папка». На ПК — колонка слева от списка, на телефоне — строка плашек с прокруткой.
 */
export function FolderPanel({
  current,
  onPick,
  actions,
}: {
  current: string;
  onPick: (key: string) => void;
  actions: ReturnType<typeof useFolderActions>;
}) {
  const t = useT();
  const [menu, setMenu] = useState<{ anchor: HTMLElement; folder: FileFolder } | null>(null);
  const data = actions.data;
  if (!data) return null;
  const count = (key: string) => data.counts[key] ?? 0;
  const canManage = data.canManage;
  const menuItems = (folder: FileFolder): ActionEntry[] => [
    {
      id: 'rename',
      label: t('files.fold.rename'),
      icon: 'edit',
      run: () => actions.rename(folder),
    },
    { id: 'sep', separator: true },
    {
      id: 'delete',
      label: t('files.fold.delete'),
      icon: 'trash',
      danger: true,
      run: () => actions.remove(folder, count(`${OWN_FOLDER_PREFIX}${folder.id}`)),
    },
  ];
  const head = 'px-2 pt-2 pb-1 text-[11.5px] font-semibold tracking-[.04em] text-muted uppercase';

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
      <div className={`${head} max-md:hidden`}>{t('files.fold.own')}</div>
      {data.items.length ? (
        data.items.map((f) => {
          const key = `${OWN_FOLDER_PREFIX}${f.id}`;
          return (
            <PanelItem
              key={key}
              folderKey={key}
              label={f.name}
              icon="folder"
              count={count(key)}
              on={current === key}
              onPick={() => onPick(key)}
              menu={canManage ? (anchor) => setMenu({ anchor, folder: f }) : undefined}
            />
          );
        })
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
          onClick={() => actions.create((f) => onPick(`${OWN_FOLDER_PREFIX}${f.id}`))}
        >
          <Icon name="plus" size="sm" />
          {t('files.fold.add')}
        </button>
      ) : null}
      {menu ? (
        <ActionMenu
          items={menuItems(menu.folder)}
          place={{ anchor: menu.anchor }}
          label={t('files.fold.menu', { name: menu.folder.name })}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </nav>
  );
}

/**
 * Плашки папок над файлами контрагента (вкладка «Файлы» карточки; прототип `fdChipsHtml`): «Все» и
 * папки, где есть его файлы, — основные, потом свои; плашек нет, если папка всего одна.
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
  // Свои папки — по порядку организации; папка, которой нет в списке (только что создана), — в конце.
  const ownIds = [
    ...own.map((f) => f.id),
    ...files.flatMap((f) => (f.folder.own ? [f.folder.own.id] : [])),
  ];
  const ownNames = new Map(
    files.flatMap((f) => (f.folder.own ? [[f.folder.own.id, f.folder.own.name] as const] : [])),
  );
  const shown = [
    ...FILE_MAIN_FOLDERS.filter((k) => count(k)).map((k) => ({
      key: k as string,
      label: mainFolderName(t, k),
      own: false,
    })),
    ...[...new Set(ownIds)]
      .map((id) => `${OWN_FOLDER_PREFIX}${id}`)
      .filter((key) => count(key))
      .map((key) => {
        const id = key.slice(OWN_FOLDER_PREFIX.length);
        return { key, label: ownNames.get(id) ?? '', own: true };
      }),
  ];
  if (shown.length < 2 && !current) return null;
  const chip = (key: string, label: string, ownFolder: boolean) => {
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
        {ownFolder ? <Icon name="folder" size="sm" /> : null}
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
      {chip('', t('files.fold.chip_all', { n: files.length }), false)}
      {shown.map((c) =>
        chip(c.key, t('files.fold.chip', { name: c.label, n: count(c.key) }), c.own),
      )}
    </div>
  );
}
