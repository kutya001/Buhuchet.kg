'use client';

import {
  bishkekDate,
  FILE_KIND_ICONS,
  fileTypeLabel,
  formatDateRu,
  formatMomentRu,
  isFileSourceKind,
  type ListSort,
  type UiTextKey,
} from '@buhuchet/domain';
import type { FileManagerRow } from '@buhuchet/shared';
import { Icon, Tag, type GridAudit, type GridColumn, type IconName } from '@buhuchet/ui';
import type { Translate } from '../l10n/translate';
import { fileSourceWithLinks } from './file-links';
import { fileSizeText } from './files-data';
import { folderOfName } from './folders';

/** По умолчанию — новые сверху по дате загрузки (прототип: `sort: {key: 'date', dir: -1}`). */
export const FILE_DEFAULT_SORT: ListSort = { key: 'date', dir: 'desc' };

/**
 * Видимые по умолчанию — как в ТЗ «Столбцы, видимые по умолчанию»: название, контрагент, источник, кто
 * загрузил, дата и примечание (прототип v95), с доработок 19.12.2026 (П9) — и «Папка» (прототип v211);
 * тип, размер и «Откуда» — в меню «Столбцы».
 */
export const FILE_DEFAULT_VISIBLE = ['name', 'src', 'fold', 'cp', 'date', 'by', 'desc'];

/** Вид источника словами: «Задача», «Загружен вручную». */
export function fileKindText(t: Translate, kind: string): string {
  return isFileSourceKind(kind) ? t(`files.kind.${kind}` as UiTextKey) : kind;
}

/** Значок вида источника (прототип `FKIND`). */
export function fileKindIcon(kind: string): IconName {
  return (isFileSourceKind(kind) ? FILE_KIND_ICONS[kind] : 'file') as IconName;
}

/** «Тип» файла: «PDF», без расширения — «ФАЙЛ». */
export const fileTypeText = (t: Translate, name: string) =>
  fileTypeLabel(name) ?? t('files.no_ext');

const dateOf = (iso: string) => formatDateRu(bishkekDate(new Date(iso)));

/** «На странице контрагента» (прототип v74 `pgFileTxt`): «Да», «Скрыт», «—». */
export function filePageText(t: Translate, page: FileManagerRow['page']): string {
  return !page ? '—' : page.hidden ? t('files.pg.hidden') : t('files.pg.yes');
}

/**
 * Столбцы Файлового менеджера — как в прототипе (modules/files.js, `renderFiles`), ключи — как на
 * сервере. У общего файла «Контрагент» — серым «общий файл». «На странице контрагента» — только при
 * включённой «Странице контрагента по ссылке» (`cppage`).
 */
export function fileColumns(t: Translate, cppage = false): GridColumn<FileManagerRow>[] {
  return [
    {
      key: 'name',
      label: t('files.col.name'),
      type: 'text',
      width: 320,
      text: (r) => r.name,
      cell: (r) => (
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <Icon name="file" size="sm" className="shrink-0 text-muted" />
          <span className="truncate font-semibold">{r.name}</span>
          {/* Доработки 08.12.2026, П4: отметка «С Google Диска» (прототип v203 `gdMark`). */}
          {r.origin === 'gdrive' ? (
            <Tag icon="cloud" title={t('files.gd.mark_hint')}>
              {t('files.gd.mark')}
            </Tag>
          ) : null}
        </span>
      ),
    },
    {
      key: 'ext',
      label: t('files.col.ext'),
      type: 'enum',
      width: 80,
      text: (r) => fileTypeText(t, r.name),
    },
    {
      key: 'kind',
      label: t('files.col.kind'),
      type: 'enum',
      width: 170,
      text: (r) => fileKindText(t, r.kind),
      cell: (r) => <Tag icon={fileKindIcon(r.kind)}>{fileKindText(t, r.kind)}</Tag>,
    },
    // Файл контрагента с ссылками (блок 2): «Источник» — его источник и все записи (прототип v124 `o.src`).
    {
      key: 'src',
      label: t('files.col.src'),
      type: 'text',
      width: 280,
      text: (r) => fileSourceWithLinks(t, r.source, r.links),
    },
    // «Папка» (доработки 19.12.2026, П9; прототип v211 столбец `fold`): своя папка или основная.
    {
      key: 'fold',
      label: t('files.col.fold'),
      type: 'enum',
      width: 180,
      text: (r) => folderOfName(t, r.folder),
      cell: (r) => (
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <Icon name="folder" size="sm" className="shrink-0 text-muted" />
          <span className="truncate">{folderOfName(t, r.folder)}</span>
        </span>
      ),
    },
    {
      key: 'cp',
      label: t('files.col.cp'),
      type: 'enum',
      width: 210,
      text: (r) => r.contractor?.name ?? t('files.cp.general'),
      cell: (r) =>
        r.contractor ? (
          r.contractor.name
        ) : (
          <span className="text-faint">{t('files.cp.general')}</span>
        ),
    },
    {
      key: 'date',
      label: t('files.col.date'),
      type: 'date',
      width: 110,
      text: (r) => dateOf(r.uploadedAt),
    },
    {
      key: 'size',
      label: t('files.col.size'),
      type: 'int',
      width: 100,
      text: (r) => fileSizeText(t, r.size),
      total: (value) => fileSizeText(t, value),
    },
    {
      key: 'by',
      label: t('files.col.by'),
      type: 'enum',
      width: 130,
      text: (r) => r.uploadedBy ?? '',
    },
    {
      key: 'desc',
      label: t('files.col.desc'),
      type: 'text',
      width: 220,
      text: (r) => r.note ?? '',
    },
    ...(cppage
      ? [
          {
            key: 'pg',
            label: t('files.col.pg'),
            type: 'enum',
            width: 190,
            text: (r) => filePageText(t, r.page),
            cell: (r) =>
              !r.page ? (
                <span className="text-faint">—</span>
              ) : r.page.hidden ? (
                <span className="inline-flex items-center gap-1 text-muted">
                  <Icon name="eyeoff" size="sm" />
                  {t('files.pg.hidden')}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1">
                  <Icon name="eye" size="sm" />
                  {t('files.pg.yes')}
                </span>
              ),
          } satisfies GridColumn<FileManagerRow>,
        ]
      : []),
  ];
}

const moment = (iso: string) => formatMomentRu(new Date(iso));

/** Служебные столбцы: «Создал» и «Изменил» — кто загрузил (прототип: `audit: x => … _cb: x.by`). */
export const FILE_AUDIT: GridAudit<FileManagerRow> = {
  createdBy: (r) => r.audit.createdBy ?? '',
  updatedBy: (r) => r.audit.updatedBy ?? r.audit.createdBy ?? '',
  createdAt: (r) => moment(r.audit.createdAt),
  updatedAt: (r) => moment(r.audit.updatedAt),
};
