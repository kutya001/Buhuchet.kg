'use client';

import { FileManagerList, type FileManagerRow } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  EmptyState,
  Icon,
  iconButtonClass,
  MiniTable,
  Note,
  useToast,
} from '@buhuchet/ui';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { api, apiFailure } from '../api-client';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { AttachDialog } from '../files/attach-dialog';
import { FileEditDialog } from '../files/file-edit-dialog';
import { windowFiles } from '../files/file-viewer';
import { FileWindow } from '../files/file-window';
import { GdriveButton, GdriveMark } from '../files/gdrive';
import { fileKindText, filePageText } from '../files/file-columns';
import { useFileDelete, useFileLinkOpen } from '../files/file-link-open';
import { fileAlsoText, fileSourceWithLinks } from '../files/file-links';
import { fileSizeText, uploadFile, useFilePageToggle, useFilesRefresh } from '../files/files-data';
import {
  FolderChips,
  folderKeyOf,
  folderOfName,
  ownFolderId,
  useFolderActions,
} from '../files/folders';
import { ContractorSentBox } from '../files/sent-files';
import { useErrorText, useT } from '../l10n/provider';
import { useShell } from '../shell/context';

const MANUAL = { kind: 'manual', id: null } as const;

/**
 * Файлы контрагента — те же, что «Файловый менеджер» показывает по столбцу «Контрагент»: файлы самого
 * контрагента, его отчётов, задач и показателей (сервер проверяет право и область).
 */
export const contractorFilesQuery = (contractorId: string) =>
  queryOptions({
    queryKey: ['files', 'contractor', contractorId],
    queryFn: async () => {
      const res = await api.api.files.manager.$get({
        query: {
          size: 'all',
          sort: 'date.desc',
          filters: JSON.stringify({ cp: { type: 'enum', vals: [contractorId] } }),
        },
      });
      if (!res.ok) throw await apiFailure(res);
      return FileManagerList.parse(await res.json());
    },
  });

/** Есть ли вкладка «Файлы»: функция «Файлы в карточках» и право «Просматривать файлы». */
export function useFilesTabOn(): boolean {
  const { access } = useShell();
  return access.feature('files') && access.can('filesView');
}

/**
 * Вкладка «Файлы» карточки контрагента (ТЗ «Карточка контрагента с вкладками»: «Документов: N» и
 * «Прикрепить»; прототип modules/contractor-card.js, `st.tab==='files'`): документы контрагента и его
 * записей; строка открывает окно файла со «Скачать». «Прикрепить» (право «Загружать файлы») кладёт файлы
 * как загруженные вручную к этому контрагенту — их видно и в «Файловом менеджере». После выбора файлов —
 * окно с необязательным примечанием; примечание — под названием файла; карандаш — «Изменить файл»
 * (прототип v95 `attachDlg`, `fileEditDlg`). Папки (доработки 19.12.2026, П9; прототип v211
 * `fdChipsHtml`): плашки «Все» и папок, где есть файлы контрагента, столбец «Папка», кнопка
 * «Переместить в папку»; «Прикрепить» при открытой своей папке кладёт файлы в неё.
 */
export function ContractorFilesTab({
  contractorId,
  name,
  archived,
}: {
  contractorId: string;
  /** Название контрагента — строка под заголовком окна «Прикрепить файл». */
  name: string;
  archived: boolean;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useFilesRefresh();
  const { access } = useShell();
  const input = useRef<HTMLInputElement>(null);
  const files = useQuery(contractorFilesQuery(contractorId));
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<DialogSlot<FileManagerRow> | null>(null);
  const [picked, setPicked] = useState<File[] | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const canEdit = access.can('filesUpload');
  const canAttach = access.can('filesUpload') && !archived;
  const cppage = access.feature('cppage');
  const togglePage = useFilePageToggle(t, toast, errorText);
  // Окно файла: записи ссылок — в их окнах, «Удалить» / «Удалить отовсюду?» (прототип v124 `openFile`).
  const links = useFileLinkOpen();
  const del = useFileDelete();
  const folders = useFolderActions();
  const [fold, setFold] = useState('');

  const attach = async (chosen: File[], note: string, folderId: string | null) => {
    setBusy(true);
    let done = 0;
    for (const file of chosen) {
      const res = await uploadFile(MANUAL, file, {
        contractorId,
        note,
        ...(folderId ? { folderId } : {}),
      });
      if (res.ok) done++;
      else
        toast(t('files.upload_failed', { name: file.name, error: errorText(res.error) }), {
          bad: true,
          icon: 'alert',
        });
    }
    await refresh();
    setBusy(false);
    if (done) toast(t('files.upload.done', { n: done }), { icon: 'clip' });
  };

  const button = canAttach ? (
    <>
      <button
        type="button"
        data-cp-attach=""
        className={buttonClass(files.data?.total ? 'default' : 'cta', 'sm')}
        disabled={busy}
        onClick={() => input.current?.click()}
      >
        <Icon name="clip" size="sm" />
        {t('cp.files.attach')}
      </button>
      {/* «С Google Диска» рядом (доработки 08.12.2026, П1): выбранные файлы — в то же окно «Прикрепить файл». */}
      <GdriveButton onPick={setPicked} what={name} />
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const chosen = [...(e.target.files ?? [])];
          e.target.value = '';
          if (chosen.length) setPicked(chosen);
        }}
      />
    </>
  ) : null;

  if (files.isError) return <Note tone="bad">{t('files.load_error')}</Note>;
  const data = files.data;
  if (!data) return null;
  const editFile = data.items.find((f) => f.id === editId) ?? null;
  // Открытая папка без файлов (файлы ушли в другую или папку удалили) — снова «Все».
  const current = data.items.some((f) => folderKeyOf(f) === fold) ? fold : '';
  const shown = current ? data.items.filter((f) => folderKeyOf(f) === current) : data.items;
  return (
    <div className="flex flex-col gap-3" data-cp-files="">
      {/* Прототип v112 `sntBox`: «Отправленные файлы» — над документами, только при «Странице контрагента». */}
      {cppage ? <ContractorSentBox contractorId={contractorId} /> : null}
      {data.total === 0 ? (
        <EmptyState icon="clip" title={t('cp.files.empty')} text={t('cp.files.empty_text')}>
          {button}
        </EmptyState>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13px] text-muted">{t('cp.files.count', { n: data.total })}</span>
            <div className="flex-1" />
            {button}
          </div>
          <FolderChips files={data.items} own={folders.own} current={current} onPick={setFold} />
          <Box>
            <MiniTable
              label={t('cp.card.tab.files')}
              empty=""
              columns={[
                { key: 'name', label: t('cp.files.col.name') },
                { key: 'src', label: t('cp.files.col.src') },
                { key: 'fold', label: t('files.col.fold') },
                { key: 'size', label: t('cp.files.col.size'), numeric: true },
                // Прототип v74: «На странице» — «глаз» и «Да» / «Скрыт» / «—».
                ...(cppage ? [{ key: 'page', label: t('cp.files.col.page') }] : []),
                // Прототип v95: карандаш «Изменить файл» — тем, у кого есть право «Загружать файлы».
                ...(canEdit ? [{ key: 'edit', label: '', numeric: true, actions: true }] : []),
              ]}
              rows={shown.map((f) => ({
                key: f.id,
                cells: {
                  name: (
                    <>
                      <span className="inline-flex items-center gap-1.5">
                        <Icon name="file" size="sm" />
                        {f.name}
                        {f.origin === 'gdrive' ? <GdriveMark /> : null}
                      </span>
                      {f.note ? (
                        <div
                          data-file-note=""
                          title={t('files.note_title')}
                          className="text-xs font-normal text-muted italic [overflow-wrap:anywhere]"
                        >
                          {f.note}
                        </div>
                      ) : null}
                      {/* Где ещё файл (доработки 16.11.2026, блок 2; прототип v124 `x.also`). */}
                      {f.links.length ? (
                        <div
                          data-file-also=""
                          className="inline-flex items-center gap-1 text-xs font-normal text-muted"
                        >
                          <Icon name="link" size="sm" />
                          {fileAlsoText(t, f.links)}
                        </div>
                      ) : null}
                    </>
                  ),
                  src: <span className="text-muted">{f.source}</span>,
                  fold: (
                    <span className="inline-flex items-center gap-1 text-muted">
                      <Icon name="folder" size="sm" />
                      {folderOfName(t, f.folder)}
                    </span>
                  ),
                  size: <span className="text-muted">{fileSizeText(t, f.size)}</span>,
                  page: !f.page ? (
                    <span className="text-faint">—</span>
                  ) : (
                    <span className="inline-flex items-center gap-1 whitespace-nowrap">
                      {f.page.canChange ? (
                        <button
                          type="button"
                          data-pgf={f.page.hidden ? 'off' : 'on'}
                          className={iconButtonClass('sm')}
                          title={t(f.page.hidden ? 'files.pg.btn_show' : 'files.pg.btn_hide')}
                          aria-label={`${t(f.page.hidden ? 'files.pg.btn_show' : 'files.pg.btn_hide')}: ${f.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            void togglePage(f, !f.page!.hidden);
                          }}
                          onKeyDown={(e) => e.stopPropagation()}
                        >
                          <Icon name={f.page.hidden ? 'eyeoff' : 'eye'} size="sm" />
                        </button>
                      ) : null}
                      <span className={f.page.hidden ? 'text-muted' : ''}>
                        {filePageText(t, f.page)}
                      </span>
                    </span>
                  ),
                  edit: (
                    <span className="inline-flex whitespace-nowrap">
                      {/* Прототип v211 `data-fmove`: «Переместить в папку» рядом с «Изменить файл». */}
                      <button
                        type="button"
                        data-file-move=""
                        className={iconButtonClass('sm')}
                        title={t('files.move.act')}
                        aria-label={t('files.move.aria', { name: f.name })}
                        onClick={(e) => {
                          e.stopPropagation();
                          folders.move([f]);
                        }}
                        onKeyDown={(e) => e.stopPropagation()}
                      >
                        <Icon name="folder" size="sm" />
                      </button>
                      <button
                        type="button"
                        data-file-edit=""
                        className={iconButtonClass('sm')}
                        title={t('files.edit_title')}
                        aria-label={t('files.edit', { name: f.name })}
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditId(f.id);
                        }}
                        onKeyDown={(e) => e.stopPropagation()}
                      >
                        <Icon name="edit" size="sm" />
                      </button>
                    </span>
                  ),
                },
                wide: ['name'],
              }))}
              onOpen={(key) => {
                const file = shown.find((f) => f.id === key);
                if (file) setOpen(openSlot(file));
              }}
            />
            <span className="text-[12px] leading-[1.4] text-muted">
              {t('cp.files.hint')} {t('files.cp.hint_edit')}
              {cppage ? ` ${t('cp.files.hint_page')}` : ''}
            </span>
          </Box>
        </>
      )}
      {open ? (
        <FileWindow
          key={`file-${open.n}`}
          // «‹ ›» — файлы вкладки по порядку (прототип v126); после «Изменить файл» — перечитанная строка.
          {...windowFiles(shown, open.data)}
          open={open.open}
          onClose={() => setOpen(closeSlot)}
          onSource={() => null}
          onEdit={(file) => setEditId(file.id)}
          onLink={links.open}
          onDelete={(file) => del.ask(file, () => setOpen(closeSlot))}
        />
      ) : null}
      {links.dialogs}
      {del.dialog}
      {folders.dialogs()}
      <AttachDialog
        files={picked}
        sub={name}
        onClose={() => setPicked(null)}
        onAttach={(note) => {
          const chosen = picked ?? [];
          setPicked(null);
          // Прототип v211: открыта своя папка — прикреплённые файлы сразу в ней.
          void attach(chosen, note, ownFolderId(current));
        }}
      />
      <FileEditDialog
        file={editFile}
        sub={
          editFile
            ? t('files.window.sub', {
                kind: fileKindText(t, editFile.kind),
                src: fileSourceWithLinks(t, editFile.source, editFile.links),
              })
            : undefined
        }
        onClose={() => setEditId(null)}
      />
    </div>
  );
}
