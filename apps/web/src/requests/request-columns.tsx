'use client';

import type { ListSort } from '@buhuchet/domain';
import type { AdminRequestRow, MyRequestRow } from '@buhuchet/shared';
import { Icon, type GridColumn } from '@buhuchet/ui';
import type { Translate } from '../l10n/translate';
import {
  REQUEST_KIND_ICON,
  RequestStatusPill,
  requestDate,
  requestDictText,
  requestMoment,
} from './request-look';

/*
 * Столбцы «Моих запросов» и Админки → «Запросы» (прототип v169 `reqCols`): ключи — как на сервере
 * (`myRequestColumns`, `adminRequestColumns`). Непрочитанный ответ — точка у номера и тема жирным.
 */

/** Сначала — с непрочитанным, потом по последнему сообщению (прототип `sort: {key: 'last', dir: -1}`). */
export const REQUEST_SORT: ListSort = { key: 'last', dir: 'desc' };

export const MY_REQUEST_VISIBLE = ['no', 'at', 'kind', 'topic', 'st', 'last'];
export const ADMIN_REQUEST_VISIBLE = [
  'no',
  'at',
  'org',
  'kind',
  'topic',
  'by',
  'st',
  'lead',
  'last',
];

type Row = MyRequestRow | AdminRequestRow;

function NoCell({ t, row }: { t: Translate; row: Row }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {row.unread ? (
        <span
          data-rq-unread=""
          role="img"
          aria-label={t('rq.unread_dot')}
          className="inline-block h-2 w-2 rounded-full bg-danger-btn"
        />
      ) : null}
      <span className={row.unread ? 'font-semibold' : undefined}>{row.no}</span>
    </span>
  );
}

const lastText = (t: Translate, r: Row) =>
  `${r.lastByAdmin ? t('rq.admin') : (r.lastBy ?? '')}, ${requestMoment(r.lastAt)}`;

function common<R extends Row>(t: Translate): Record<string, GridColumn<R>> {
  return {
    no: {
      key: 'no',
      label: t('rq.col.no'),
      type: 'int',
      width: 76,
      text: (r) => String(r.no),
      cell: (r) => <NoCell t={t} row={r} />,
    },
    at: {
      key: 'at',
      label: t('rq.col.at'),
      type: 'date',
      width: 100,
      text: (r) => requestDate(r.createdAt),
    },
    kind: {
      key: 'kind',
      label: t('rq.col.kind'),
      type: 'enum',
      width: 170,
      text: (r) => t(`rq.kind.${r.kind}`),
      cell: (r) => (
        <span className="inline-flex items-center gap-1.5">
          <Icon name={REQUEST_KIND_ICON[r.kind]} size="sm" className="text-muted" />
          {t(`rq.kind.${r.kind}`)}
        </span>
      ),
    },
    topic: {
      key: 'topic',
      label: t('rq.col.topic'),
      type: 'text',
      width: 260,
      text: (r) => r.topic,
      cell: (r) => <span className={r.unread ? 'font-semibold' : undefined}>{r.topic}</span>,
    },
    st: {
      key: 'st',
      label: t('rq.col.st'),
      type: 'enum',
      width: 180,
      text: (r) => t(`rq.st.${r.shown}`),
      cell: (r) => <RequestStatusPill t={t} shown={r.shown} />,
    },
    last: {
      key: 'last',
      label: t('rq.col.last'),
      type: 'datetime',
      width: 230,
      text: (r) => lastText(t, r),
    },
    dict: {
      key: 'dict',
      label: t('rq.col.dict'),
      type: 'enum',
      width: 170,
      text: (r) => requestDictText(t, r),
    },
    where: {
      key: 'where',
      label: t('rq.col.where'),
      type: 'text',
      width: 240,
      text: (r) => r.wherePath,
    },
  };
}

export function myRequestColumns(t: Translate): GridColumn<MyRequestRow>[] {
  const c = common<MyRequestRow>(t);
  return [
    c.no!,
    c.at!,
    c.kind!,
    c.topic!,
    // «Отправил» — скрыт по умолчанию (прототип `reqCols`: `hide: !adm`).
    { key: 'by', label: t('rq.col.by'), type: 'enum', width: 130, text: (r) => r.createdBy ?? '' },
    c.st!,
    c.last!,
    c.dict!,
    c.where!,
  ];
}

export function adminRequestColumns(t: Translate): GridColumn<AdminRequestRow>[] {
  const c = common<AdminRequestRow>(t);
  return [
    c.no!,
    c.at!,
    { key: 'org', label: t('rq.col.org'), type: 'enum', width: 180, text: (r) => r.orgName },
    c.kind!,
    c.topic!,
    { key: 'by', label: t('rq.col.by'), type: 'enum', width: 130, text: (r) => r.createdBy ?? '' },
    c.st!,
    {
      key: 'lead',
      label: t('rq.col.lead'),
      type: 'enum',
      width: 130,
      text: (r) => r.leadLogin ?? '',
      cell: (r) => r.leadLogin ?? <span className="text-faint">—</span>,
    },
    c.last!,
    c.dict!,
    c.where!,
    { key: 'ver', label: t('rq.col.ver'), type: 'enum', width: 130, text: (r) => r.whereVer },
  ];
}
