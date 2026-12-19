'use client';

import { isFileMainFolder, OWN_FOLDER_PREFIX, type ListFilterValue } from '@buhuchet/domain';
import { FileLink, FileManagerList, ListValues, type FileManagerRow } from '@buhuchet/shared';
import {
  DataGrid,
  EmptyState,
  Hint,
  Icon,
  useToast,
  type ActionEntry,
  type GridBulkAction,
  type IconName,
} from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useEffectEvent, useMemo, useState, type ReactNode } from 'react';
import { api, apiFailure, callApi } from '../api-client';
import { openContractorCard } from '../contractors/card-store';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { ServiceActionDialog } from '../finance/service-card';
import { useKpiEntry } from '../kpi/kpi-entry';
import { useErrorText, useFailText, useT } from '../l10n/provider';
import { useListExport } from '../lists/export';
import { useGridLabels } from '../lists/grid-labels';
import { useListPage, type FetchListPage } from '../lists/use-list-page';
import { useViewSettings } from '../lists/view-settings';
import { useShell } from '../shell/context';
import { useReportActions } from '../reports/report-actions';
import { openProjectCard } from '../projects/project-card-store';
import { useTaskActions } from '../tasks/task-actions';
import { taskQuery } from '../tasks/tasks-data';
import {
  FILE_AUDIT,
  FILE_DEFAULT_SORT,
  FILE_DEFAULT_VISIBLE,
  fileColumns,
  fileKindIcon,
  fileKindText,
} from './file-columns';
import { FileEditDialog } from './file-edit-dialog';
import { useFileDelete, useFileLinkOpen } from './file-link-open';
import { fileLinkText, fileSourceWithLinks } from './file-links';
import { FileWindow, UploadDialog, type UploadChoice } from './file-window';
import { windowFiles } from './file-viewer';
import { SentFilesTab } from './sent-files';
import {
  managerSummaryQuery,
  pickedFilesProblem,
  uploadFile,
  useFilePageToggle,
  useFilesRefresh,
} from './files-data';
import {
  fileFoldersQuery,
  folderIcon,
  folderKeyName,
  FolderPanel,
  ownFolderId,
  useFolderActions,
} from './folders';

const GRID_KEY = 'files.list';
const MANUAL = { kind: 'manual', id: null } as const;

/**
 * Открытая папка (доработки 19.12.2026, П9; прототип v211 `FD_OPEN`) — фильтр «Папка» запроса списка с
 * одним значением; '' — «Все файлы». Плашкой фильтра над списком она не показывается и «Сбросить всё»
 * её не трогает (в прототипе папка живёт отдельно от фильтров), пустая папка — «В папке пока нет
 * файлов», а не «Ничего не найдено».
 */
function folderOf(filters: Record<string, ListFilterValue>): string {
  const f = filters.fold;
  return f?.type === 'enum' && f.vals.length === 1 ? (f.vals[0] ?? '') : '';
}

function withFolder(
  filters: Record<string, ListFilterValue>,
  key: string,
): Record<string, ListFilterValue> {
  const { fold: _, ...rest } = filters;
  return key ? { ...rest, fold: { type: 'enum', vals: [key] } } : rest;
}

/** «+ Добавить» → «Загрузить файл» в модуле (прототип `filesAdd`). */
function useUploadRequest(run: () => void) {
  const { addRequest, clearAddRequest } = useShell();
  const request = addRequest?.moduleId === 'files' ? addRequest : null;
  const start = useEffectEvent((actionId: string) => {
    if (actionId === 'upload') run();
  });
  useEffect(() => {
    if (!request) return;
    start(request.actionId);
    clearAddRequest();
  }, [request, clearAddRequest]);
}

/**
 * «Загрузить файл» модуля (прототип `uploadDlg`): окно выбора файлов, контрагента и примечания и сама
 * загрузка; `start` открывает окно, `dialog` — в разметку экрана. Его зовут «+ Добавить» и пустой
 * список на обеих вкладках Файлового менеджера.
 */
export function useManualUpload() {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useFilesRefresh();
  const { access } = useShell();
  const cppage = access.feature('cppage');
  const [upload, setUpload] = useState<DialogSlot<null> | null>(null);
  const [uploading, setUploading] = useState(false);
  // Своя папка, открытая в «Файловом менеджере»: «Загрузить файл» кладёт в неё (прототип v211
  // `uploadDlg(null, FD_OPEN)`); поле «Папка» — только когда свои папки есть.
  const [folder, setFolder] = useState<string | null>(null);
  const folders = useQuery({ ...fileFoldersQuery(), enabled: upload !== null });
  const start = useCallback(() => setUpload(openSlot(null)), []);
  useUploadRequest(start);

  const problemOf = (files: File[]): string | null => {
    const problem = pickedFilesProblem(files);
    if (!problem) return null;
    return 'names' in problem
      ? t('files.too_large', { names: problem.names })
      : t('files.upload_failed', {
          name: problem.name,
          error: errorText({ code: problem.code, message: '' }),
        });
  };

  const send = async (choice: UploadChoice) => {
    setUploading(true);
    let done = 0;
    for (const file of choice.files) {
      const res = await uploadFile(MANUAL, file, {
        contractorId: choice.contractorId,
        note: choice.note,
        ...(cppage && choice.contractorId ? { page: choice.page } : {}),
        ...(choice.folderId ? { folderId: choice.folderId } : {}),
      });
      if (res.ok) done++;
      else
        toast(t('files.upload_failed', { name: file.name, error: errorText(res.error) }), {
          bad: true,
          icon: 'alert',
        });
    }
    await refresh();
    setUploading(false);
    if (done) {
      setUpload(closeSlot);
      toast(t('files.upload.done', { n: done }), { icon: 'upload' });
    }
  };

  // Окно ждёт список своих папок: поле «Папка» и выбранная открытая папка — с первого кадра.
  const dialog =
    upload && (folders.data || folders.isError) ? (
      <UploadDialog
        key={`upload-${upload.n}`}
        open={upload.open}
        onClose={() => setUpload(closeSlot)}
        busy={uploading}
        problemOf={problemOf}
        onUpload={(choice) => void send(choice)}
        cppage={cppage}
        own={folders.data?.items ?? []}
        folder={folder}
      />
    ) : null;
  return { start, dialog, setFolder };
}

/**
 * Экран «Файлового менеджера» (прототип v112 `filesTabs`): при «Странице контрагента по ссылке» —
 * вкладки «Все файлы» и «Файлы от контрагентов», иначе — один список.
 */
export function FilesScreen({ tab }: { tab: string | null }) {
  const upload = useManualUpload();
  return tab === 'sent' ? <SentFilesTab after={upload.dialog} /> : <FilesManager upload={upload} />;
}

/**
 * «Файловый менеджер» (задача 2.29; ТЗ «Файловый менеджер»; прототип modules/files.js, `renderFiles`):
 * плашки по видам источника («К задачам», «Загружено вручную»…; нажатие — фильтр «Откуда»), общий
 * список всех видимых файлов с поиском, фильтрами, группировкой и «В Excel». Строка открывает окно
 * файла с просмотром картинок и PDF; в «⋯» — «Открыть», «Скачать», «Перейти к источнику» и «Удалить»
 * (свой файл — в течение суток, чужой — с правом «Удалять файлы»). «Загрузить файл» — из «+ Добавить»
 * и пустого списка.
 */
export function FilesManager({
  upload,
}: {
  upload: { start: () => void; dialog: ReactNode; setFolder: (id: string | null) => void };
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const failText = useFailText();
  const togglePage = useFilePageToggle(t, toast, errorText);
  const client = useQueryClient();
  const labels = useGridLabels('files.count');
  const { search, clearSearch, access } = useShell();
  const cppage = access.feature('cppage');
  const columns = useMemo(() => fileColumns(t, cppage), [t, cppage]);
  const view = useViewSettings(GRID_KEY);
  const summary = useQuery(managerSummaryQuery);
  const folders = useFolderActions();
  const tasks = useTaskActions();
  const reports = useReportActions();
  const kpi = useKpiEntry();
  const [card, setCard] = useState<DialogSlot<FileManagerRow> | null>(null);
  const [service, setService] = useState<DialogSlot<string> | null>(null);
  // Записи ссылок («Перейти к источнику: …», «Источник» окна файла) и «Удалить отовсюду?».
  const links = useFileLinkOpen();
  const del = useFileDelete();
  const [editId, setEditId] = useState<string | null>(null);

  const fetchPage = useCallback<FetchListPage<FileManagerRow>>(async (params) => {
    const res = await api.api.files.manager.$get({ query: params });
    if (!res.ok) throw await apiFailure(res);
    return FileManagerList.parse(await res.json());
  }, []);
  const loadValues = useCallback(async (col: string, q?: string) => {
    const res = await api.api.files.manager.values.$get({ query: q ? { col, q } : { col } });
    if (!res.ok) throw await apiFailure(res);
    return ListValues.parse(await res.json());
  }, []);
  const list = useListPage({
    gridKey: GRID_KEY,
    columns,
    defaultVisible: FILE_DEFAULT_VISIBLE,
    settings: view.settings,
    defaultSort: FILE_DEFAULT_SORT,
    search,
    enabled: view.ready,
    fetchPage,
  });
  const { params, visible } = list;
  const sendExport = useCallback(
    () => api.api.files.manager.export.$get({ query: { ...params, cols: visible.join(',') } }),
    [params, visible],
  );
  const exporter = useListExport(sendExport);
  const canUpload = access.can('filesUpload');
  const startUpload = upload.start;
  const current = folderOf(list.filters);
  const ownOpen = ownFolderId(current);
  const setUploadFolder = upload.setFolder;
  useEffect(() => setUploadFolder(ownOpen), [ownOpen, setUploadFolder]);
  const pickFolder = (key: string) => list.setFilters(withFolder(list.filters, key));
  const gridFilters = current ? withFolder(list.filters, '') : list.filters;

  const download = async (file: FileManagerRow) => {
    const res = await callApi(() => api.api.files[':id'].link.$get({ param: { id: file.id } }));
    if (!res.ok) return toast(errorText(res.error), { bad: true, icon: 'alert' });
    globalThis.location.assign(FileLink.parse(res.data).url);
  };

  /**
   * «Перейти к источнику» (прототип `f.open`): карточка отчёта или задачи, окно значения показателя,
   * у файла контрагента (из свидетельства и выписки) — вкладка «Файлы» его карточки, у файла разовой
   * услуги и её оплаты — карточка услуги (прототип `serviceCard`), у файла проекта — карточка проекта,
   * у файла оплаты за обслуживание и финансовой операции — окно оплаты и окно операции (доработки
   * 20.11.2026, пакет 2, блок 5, пункт 1).
   */
  const sourceOf = (file: FileManagerRow): (() => void) | null => {
    // Файл контрагента (из документов и принятый от него, блок 2) — вкладка «Файлы» его карточки.
    if ((file.kind === 'contractor' || file.kind === 'sent_file') && file.contractor) {
      const { id } = file.contractor;
      return () => openContractorCard({ id }, 'files');
    }
    if (file.kind === 'report' && file.sourceId) {
      const id = file.sourceId;
      return () => reports.openCard({ id });
    }
    if (file.kind === 'task' && file.sourceId) {
      const id = file.sourceId;
      return () =>
        void client
          .fetchQuery(taskQuery(id))
          .then((task) => tasks.openCard(task))
          .catch((e: unknown) => toast(failText(e), { bad: true }));
    }
    if (file.kind === 'indicator_value' && file.contractor && file.sourceRef) {
      const { id } = file.contractor;
      const month = file.sourceRef;
      return () => void kpi.open(id, month);
    }
    // Файл проекта и его транша (задача 2.26) — карточка проекта (`sourceRef` — номер проекта).
    if (file.kind === 'project' && (file.sourceRef ?? file.sourceId)) {
      const id = (file.sourceRef ?? file.sourceId)!;
      return () => openProjectCard(id);
    }
    if (file.kind === 'one_off_service' && file.sourceRef) {
      const id = file.sourceRef;
      return () => setService(openSlot(id));
    }
    if ((file.kind === 'fee_payment' || file.kind === 'money_operation') && file.sourceId) {
      const link = { kind: file.kind, id: file.sourceId };
      return () => links.open(link);
    }
    return null;
  };

  /**
   * «Перейти к источнику» (прототип v124 `fGoActs`): у файла контрагента с ссылками — «…: файлы
   * контрагента» и по пункту на каждую видимую запись.
   */
  const sourceActions = (file: FileManagerRow): ActionEntry[] => {
    const source = sourceOf(file);
    if (!file.links.length)
      return source
        ? [
            {
              id: 'source',
              label: t('files.act.source'),
              icon: fileKindIcon(file.kind),
              run: source,
            },
          ]
        : [];
    return [
      ...(source
        ? [
            {
              id: 'source',
              label: t('files.act.source_cp'),
              icon: 'building' as IconName,
              run: source,
            },
          ]
        : []),
      ...file.links.map((link) => ({
        id: `source-${link.kind}-${link.id}`,
        label: t('files.act.source_to', { name: fileLinkText(t, link, 'nm') }),
        icon: 'link' as IconName,
        run: () => links.open(link),
      })),
    ];
  };

  const actions = (file: FileManagerRow): ActionEntry[] => {
    return [
      {
        id: 'open',
        label: t('files.act.open'),
        icon: 'eye',
        run: () => setCard(openSlot(file)),
      },
      {
        id: 'download',
        label: t('files.act.download'),
        icon: 'download',
        run: () => void download(file),
      },
      ...sourceActions(file),
      // Прототип v95 `fEditAct`: «Изменить» — название, примечание, замена; без права — с причиной.
      {
        id: 'edit',
        label: t('files.act.edit'),
        icon: 'edit' as IconName,
        disabled: !file.canEdit,
        reason: file.canEdit ? undefined : t('files.act.edit_reason'),
        run: () => setEditId(file.id),
      },
      // Прототип v211 `fMoveAct`: «Переместить в папку» — право «Загружать файлы», без него — с причиной.
      {
        id: 'move',
        label: t('files.move.act'),
        icon: 'folder' as IconName,
        disabled: !canUpload,
        reason: canUpload ? undefined : t('files.act.edit_reason'),
        run: () => folders.move([file]),
      },
      // Прототип v74 `pgFileAct`: у файла контрагента не задачи; без права — недоступно с причиной.
      ...(file.page
        ? [
            {
              id: 'page',
              label: t(file.page.hidden ? 'files.act.pg_show' : 'files.act.pg_hide'),
              icon: (file.page.hidden ? 'eye' : 'eyeoff') as IconName,
              disabled: !file.page.canChange,
              reason: file.page.canChange ? undefined : t('err.page_manage_right'),
              run: () => void togglePage(file, !file.page!.hidden),
            },
          ]
        : []),
      { id: 'sep', separator: true as const },
      {
        id: 'delete',
        label: t(file.links.length ? 'files.act.delete_all' : 'files.act.delete'),
        icon: 'trash',
        danger: true,
        disabled: !file.canDelete,
        reason: file.canDelete ? undefined : t('err.file_delete_forbidden'),
        run: () => del.ask(file),
      },
    ];
  };

  // «В папку» отмеченных (прототип v211 `bulk`): право «Загружать файлы».
  const bulk: GridBulkAction<FileManagerRow>[] | undefined = canUpload
    ? [
        {
          id: 'move',
          label: t('files.move.bulk'),
          icon: 'folder',
          run: (rows, done) => folders.move(rows, done),
        },
      ]
    : undefined;
  const addAction = canUpload
    ? [
        {
          id: 'add',
          icon: 'plus' as const,
          label: t('files.empty.add'),
          primary: true,
          onClick: startUpload,
        },
      ]
    : [];
  // Файлов нет совсем — пустой модуль с пояснением (ТЗ «Пустые состояния и первый вход»; прототип
  // ui/empty.js, `files`); в открытой папке — «В папке пока нет файлов» (прототип v211).
  const empty = current ? (
    <EmptyState
      icon="folder"
      title={t('files.fold.empty')}
      text={ownOpen ? t('files.fold.empty_own') : undefined}
    />
  ) : summary.data?.empty ? (
    <EmptyState
      icon="folder"
      title={t('files.empty.first')}
      text={t('files.empty.first_text')}
      actions={addAction}
    />
  ) : (
    <EmptyState icon="folder" title={t('files.empty')} actions={addAction} />
  );

  const rowOf = (id: string) => list.data?.items.find((r) => r.id === id);
  // Файл окна «Изменить файл»: строка списка, а если её уже нет на странице — файл открытого окна.
  const editFile = editId ? (rowOf(editId) ?? (card?.data.id === editId ? card.data : null)) : null;

  const currentName = current ? folderKeyName(t, current, folders.own) : '';

  return (
    // Прототип v211 `.fd-wrap`: панель папок слева (240 px), на телефоне — строкой над списком.
    <div className="grid grid-cols-[240px_minmax(0,1fr)] items-start gap-3.5 max-md:flex max-md:flex-col max-md:gap-2.5">
      <FolderPanel current={current} onPick={pickFolder} actions={folders} />
      <div className="flex min-w-0 flex-col gap-2">
        {current ? (
          <div data-fold-current={current} className="flex flex-wrap items-center gap-2">
            <Icon name={isFileMainFolder(current) ? folderIcon(current) : 'folder'} size="sm" />
            <b className="font-semibold">{currentName}</b>
            <Hint>
              {t(
                current.startsWith(OWN_FOLDER_PREFIX)
                  ? 'files.fold.cur_own'
                  : 'files.fold.cur_main',
              )}
            </Hint>
          </div>
        ) : null}
        <DataGrid
          columns={columns}
          audit={FILE_AUDIT}
          defaultVisible={FILE_DEFAULT_VISIBLE}
          defaultSort={FILE_DEFAULT_SORT}
          settings={view.settings}
          onSettingsChange={view.save}
          onResetView={() => void view.reset()}
          data={view.ready ? list.data : undefined}
          onPageChange={list.setPage}
          error={list.error}
          errorText={list.errorText}
          errorTextOf={list.errorTextOf}
          onRetry={list.retry}
          filters={gridFilters}
          // Свой фильтр столбца «Папка» заменяет открытую папку, остальные фильтры её сохраняют.
          onFiltersChange={(next) => list.setFilters(next.fold ? next : withFolder(next, current))}
          loadValues={loadValues}
          search={search}
          onClearSearch={clearSearch}
          onExport={access.can('export') ? () => void exporter.run() : undefined}
          exporting={exporter.exporting}
          empty={empty}
          rowKey={(r) => r.id}
          titleKey="name"
          label={t('nav.files')}
          labels={labels}
          actions={actions}
          bulk={bulk}
          onOpen={(r) => setCard(openSlot(r))}
        />
      </div>
      {card ? (
        <FileWindow
          key={`file-${card.n}`}
          // «‹ ›» — строки списка на экране в том же порядке (прототип v126 `fvGridRows`); после
          // «Изменить файл» окно показывает перечитанную строку.
          {...windowFiles(list.data?.items ?? [], card.data)}
          open={card.open}
          onClose={() => setCard(closeSlot)}
          onSource={sourceOf}
          onEdit={(file) => setEditId(file.id)}
          onLink={links.open}
          onDelete={(file) => del.ask(file, () => setCard(closeSlot))}
        />
      ) : null}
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
      {upload.dialog}
      {folders.dialogs((id) => {
        if (current === `${OWN_FOLDER_PREFIX}${id}`) pickFolder('');
      })}
      {del.dialog}
      {service ? (
        <ServiceActionDialog
          key={`service-${service.n}`}
          action={{ act: 'card', id: service.data }}
          open={service.open}
          onClose={() => setService(closeSlot)}
        />
      ) : null}
      {links.dialogs}
      {tasks.dialogs}
      {reports.dialogs}
      {kpi.dialog}
    </div>
  );
}
