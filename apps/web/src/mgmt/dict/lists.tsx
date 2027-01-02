'use client';

import { formatMomentRu, formatSom, type GridKey, type ListSort } from '@buhuchet/domain';
import type { FirmAccountRow, ListValues } from '@buhuchet/shared';
import {
  ConfirmDialog,
  DataGrid,
  EmptyState,
  Pill,
  useToast,
  type ActionEntry,
  type GridAudit,
  type GridColumn,
  type IconName,
} from '@buhuchet/ui';
import { useCallback, useMemo, useState } from 'react';
import { closeSlot, openSlot, type DialogSlot } from '../../dialog-slot';
import { useErrorText, useT } from '../../l10n/provider';
import { useListExport } from '../../lists/export';
import { useGridLabels } from '../../lists/grid-labels';
import { useListPage, type FetchListPage } from '../../lists/use-list-page';
import { useViewSettings } from '../../lists/view-settings';
import { useShell } from '../../shell/context';
import {
  deleteCategory,
  deleteSupplier,
  editCategory,
  exportAccounts,
  exportCategories,
  exportSuppliers,
  fetchAccounts,
  fetchAccountValues,
  fetchCategories,
  fetchCategoryValues,
  fetchSuppliers,
  fetchSupplierValues,
  useMgmtRefresh,
  type CategoryListRow,
  type SupplierListRow,
} from '../money-data';
import { KindLabel } from '../icons';
import { extraColumn, NAME_ASC } from '../ops/list-columns';
import type { MoneyWindows } from '../ops/windows';

/* Списки вкладки «Справочники» (прототип v229 renderMaDict): общий список платформы. */

function FirmGrid<R>({
  gridKey,
  countKey,
  columns,
  visible,
  sort,
  audit,
  fetchPage,
  loadValues,
  exportRows,
  rowKey,
  label,
  empty,
  icon,
  emptyAction,
  actions,
  onOpen,
  rowTone,
}: {
  gridKey: GridKey;
  countKey: Parameters<typeof useGridLabels>[0];
  columns: GridColumn<R>[];
  visible: readonly string[];
  sort: ListSort | null;
  audit: GridAudit<R> | false;
  fetchPage: FetchListPage<R>;
  loadValues: (col: string, q?: string) => Promise<ListValues>;
  exportRows: Parameters<typeof useListExport>[0] extends () => infer P
    ? (query: Record<string, string> & { cols: string }) => P
    : never;
  rowKey: (r: R) => string;
  label: string;
  empty: string;
  icon: IconName;
  emptyAction?: { label: string; run: () => void };
  actions?: (r: R) => ActionEntry[];
  onOpen: (r: R) => void;
  rowTone?: (r: R) => 'muted' | undefined;
}) {
  const { search, clearSearch, access } = useShell();
  const labels = useGridLabels(countKey);
  const view = useViewSettings(gridKey);
  const list = useListPage({
    gridKey,
    columns,
    audit: Boolean(audit),
    defaultVisible: visible,
    settings: view.settings,
    defaultSort: sort,
    search,
    enabled: view.ready,
    fetchPage,
  });
  const { params, visible: shown } = list;
  const sendExport = useCallback(
    () => exportRows({ ...params, cols: shown.join(',') }),
    [exportRows, params, shown],
  );
  const exporter = useListExport(sendExport);
  return (
    <DataGrid
      columns={columns}
      audit={audit || undefined}
      defaultVisible={visible}
      defaultSort={sort}
      settings={view.settings}
      onSettingsChange={view.save}
      onResetView={() => void view.reset()}
      data={view.ready ? list.data : undefined}
      onPageChange={list.setPage}
      error={list.error}
      errorText={list.errorText}
      errorTextOf={list.errorTextOf}
      onRetry={list.retry}
      filters={list.filters}
      onFiltersChange={list.setFilters}
      loadValues={loadValues}
      search={search}
      onClearSearch={clearSearch}
      onExport={access.can('export') ? () => void exporter.run() : undefined}
      exporting={exporter.exporting}
      empty={
        <EmptyState
          icon={icon}
          title={empty}
          actions={
            emptyAction
              ? [
                  {
                    id: 'add',
                    icon: 'plus',
                    label: emptyAction.label,
                    primary: true,
                    onClick: emptyAction.run,
                  },
                ]
              : undefined
          }
        />
      }
      rowKey={rowKey}
      titleKey="name"
      label={label}
      labels={labels}
      actions={actions}
      onOpen={onOpen}
      rowTone={rowTone}
    />
  );
}

const money = <R,>(
  key: string,
  label: string,
  width: number,
  value: (r: R) => number,
): GridColumn<R> => ({
  key,
  label,
  type: 'money',
  width,
  total: (v) => formatSom(v),
  text: (r) => formatSom(value(r)),
});

const SUP_AUDIT: GridAudit<SupplierListRow> = {
  createdBy: (s) => s.audit.createdBy ?? '',
  updatedBy: (s) => s.audit.updatedBy ?? s.audit.createdBy ?? '',
  createdAt: (s) => formatMomentRu(new Date(s.audit.createdAt)),
  updatedAt: (s) => formatMomentRu(new Date(s.audit.updatedAt)),
};
const SUP_VISIBLE = ['name', 'inn', 'phone', 'rq', 'debt', 'adv', 'note'];

export function SuppliersList({ windows }: { windows: MoneyWindows }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useMgmtRefresh();
  const { access } = useShell();
  const edit = access.can('maEdit');
  const [del, setDel] = useState<DialogSlot<SupplierListRow> | null>(null);
  const columns = useMemo<GridColumn<SupplierListRow>[]>(
    () => [
      {
        key: 'name',
        label: t('ma.sup.col.name'),
        type: 'text',
        width: 250,
        text: (s) => s.name,
        cell: (s) => <span className="font-semibold">{s.name}</span>,
      },
      { key: 'inn', label: t('ma.sup.inn'), type: 'text', width: 150, text: (s) => s.inn },
      { key: 'phone', label: t('ma.sup.phone'), type: 'text', width: 140, text: (s) => s.phone },
      { key: 'rq', label: t('ma.sup.rq'), type: 'text', width: 220, text: (s) => s.requisites },
      money('debt', t('ma.sup.col.debt'), 125, (s) => s.debt),
      money('adv', t('ma.sup.col.adv'), 120, (s) => s.advance),
      { key: 'note', label: t('ma.f.note'), type: 'text', width: 180, text: (s) => s.note },
      extraColumn(t, 'due', 'ma.sup.col.due', 'date', { width: 180 }),
      extraColumn(t, 'late', 'ma.sup.col.late', 'money', { total: true }),
      extraColumn(t, 'paid', 'ma.sup.col.paid', 'money', { total: true }),
      extraColumn(t, 'last', 'ma.sup.col.last', 'date', { width: 140 }),
      extraColumn(t, 'cnt', 'ma.sup.col.cnt', 'int', { width: 140 }),
      extraColumn(t, 'cats', 'ma.sup.col.cats', 'text', { width: 200 }),
      extraColumn(t, 'iscp', 'ma.sup.col.iscp', 'enum', { width: 130 }),
    ],
    [t],
  );
  const actions = (s: SupplierListRow): ActionEntry[] => [
    {
      id: 'open',
      label: t('ma.open'),
      icon: 'briefcase',
      run: () => windows.supplierCard(s.id),
    },
    ...(edit
      ? ([
          {
            id: 'edit',
            label: t('ma.edit'),
            icon: 'edit',
            run: () => windows.editSupplier(s),
          },
          {
            id: 'bill',
            label: t('ma.sup.bill'),
            icon: 'coins',
            run: () => windows.expense({ supplierId: s.id, unpaid: true }),
          },
          { id: 's1', separator: true },
          {
            id: 'delete',
            label: t('ma.delete'),
            icon: 'trash',
            danger: true,
            disabled: s.used,
            reason: t('err.firm_supplier_used'),
            run: () => setDel(openSlot(s)),
          },
        ] satisfies ActionEntry[])
      : []),
  ];
  const remove = async (s: SupplierListRow) => {
    const res = await deleteSupplier(s.id, s.version);
    refresh();
    if (!res.ok) return void toast(errorText(res.error), { bad: true });
    toast(t('ma.sup.deleted'), { icon: 'trash' });
  };
  return (
    <>
      <FirmGrid
        gridKey="ma.sup"
        countKey="ma.sup.count"
        columns={columns}
        visible={SUP_VISIBLE}
        sort={NAME_ASC}
        audit={SUP_AUDIT}
        fetchPage={fetchSuppliers}
        loadValues={fetchSupplierValues}
        exportRows={exportSuppliers}
        rowKey={(s) => s.id}
        label={t('ma.dict.sup')}
        empty={t('ma.sup.empty')}
        icon="briefcase"
        emptyAction={edit ? { label: t('ma.sup.add'), run: windows.newSupplier } : undefined}
        actions={actions}
        onOpen={(s) => windows.supplierCard(s.id)}
      />
      {del ? (
        <ConfirmDialog
          key={del.n}
          open={del.open}
          onClose={() => setDel(closeSlot)}
          title={t('ma.sup.del_title', { name: del.data.name })}
          text={t('ma.sup.del_text')}
          ok={t('ma.delete')}
          danger
          onConfirm={() => void remove(del.data)}
        />
      ) : null}
    </>
  );
}

const CAT_VISIBLE = ['name', 'k', 'st', 'sum'];

export function CategoriesList({ windows }: { windows: MoneyWindows }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useMgmtRefresh();
  const { access } = useShell();
  const edit = access.can('maEdit');
  const columns = useMemo<GridColumn<CategoryListRow>[]>(
    () => [
      {
        key: 'name',
        label: t('ma.cat.col.name'),
        type: 'text',
        width: 280,
        text: (c) => c.name,
        cell: (c) => (
          <span className="font-semibold">
            <KindLabel icon={c.icon} dir={-1}>
              {c.name}
            </KindLabel>
          </span>
        ),
      },
      {
        key: 'k',
        label: t('ma.cat.col.kind'),
        type: 'enum',
        width: 150,
        text: (c) => t(c.system ? 'ma.cat.k.sys' : 'ma.cat.k.own'),
      },
      {
        key: 'st',
        label: t('ma.cat.col.state'),
        type: 'enum',
        width: 130,
        text: (c) => t(c.hidden ? 'ma.cat.s.off' : 'ma.cat.s.on'),
        cell: (c) => (
          <Pill size="sm" tone={c.hidden ? 'plain' : 'ok'}>
            {t(c.hidden ? 'ma.cat.s.off' : 'ma.cat.s.on')}
          </Pill>
        ),
      },
      money('sum', t('ma.cat.col.sum'), 190, (c) => c.sum),
      extraColumn(t, 'yr', 'ma.cat.col.yr', 'money', { total: true }),
      extraColumn(t, 'mn', 'ma.cat.col.mn', 'money', { total: true }),
      extraColumn(t, 'plan', 'ma.cat.col.plan', 'money', { total: true, width: 165 }),
      extraColumn(t, 'n', 'ma.cat.col.n', 'int', { width: 110 }),
      extraColumn(t, 'last', 'ma.cat.col.last', 'date', { width: 155 }),
      extraColumn(t, 'sups', 'ma.cat.col.sups', 'text', { width: 220 }),
    ],
    [t],
  );
  const run = async (action: ReturnType<typeof editCategory>, done: string) => {
    const res = await action;
    refresh();
    if (!res.ok) return void toast(errorText(res.error), { bad: true });
    toast(done, { icon: 'check' });
  };
  const actions = (c: CategoryListRow): ActionEntry[] =>
    c.system || !edit
      ? []
      : [
          {
            id: 'rename',
            label: t('ma.cat.rename'),
            icon: 'edit',
            run: () => windows.category(c),
          },
          {
            id: 'hide',
            label: t(c.hidden ? 'ma.cat.show' : 'ma.cat.hide'),
            icon: c.hidden ? 'eye' : 'eyeoff',
            run: () =>
              void run(
                editCategory(c.id, { version: c.version, hidden: !c.hidden }),
                t('ma.cat.saved'),
              ),
          },
          {
            id: 'delete',
            label: t('ma.delete'),
            icon: 'trash',
            danger: true,
            disabled: c.used,
            reason: t('err.firm_category_used'),
            run: () => void run(deleteCategory(c.id, c.version), t('ma.cat.deleted')),
          },
        ];
  return (
    <FirmGrid
      gridKey="ma.cats"
      countKey="ma.cat.count"
      columns={columns}
      visible={CAT_VISIBLE}
      sort={NAME_ASC}
      audit={false}
      fetchPage={fetchCategories}
      loadValues={fetchCategoryValues}
      exportRows={exportCategories}
      rowKey={(c) => c.id}
      label={t('ma.dict.cats')}
      empty={t('ma.list.empty')}
      icon="list"
      actions={edit ? actions : undefined}
      onOpen={(c) => {
        if (c.system) return void toast(t('ma.cat.sys_note'), { icon: 'info' });
        if (edit) windows.category(c);
      }}
      rowTone={(c) => (c.hidden ? 'muted' : undefined)}
    />
  );
}

const ACC_VISIBLE = ['name', 'sub', 'a0', 'b'];

export function AccountsList({ windows }: { windows: MoneyWindows }) {
  const t = useT();
  const columns = useMemo<GridColumn<FirmAccountRow>[]>(
    () => [
      {
        key: 'name',
        label: t('ma.accs.col.name'),
        type: 'text',
        width: 220,
        text: (a) => a.name,
        cell: (a) => <span className="font-semibold">{a.name}</span>,
      },
      { key: 'sub', label: t('ma.accs.col.sub'), type: 'text', width: 260, text: (a) => a.sub },
      money('a0', t('ma.accs.col.opening'), 190, (a) => a.opening),
      money('b', t('ma.accs.col.balance'), 150, (a) => a.balance),
      extraColumn(t, 'kind', 'ma.accs.col.kind', 'enum'),
      extraColumn(t, 'in', 'ma.accs.col.in', 'money', { total: true, width: 190 }),
      extraColumn(t, 'out', 'ma.accs.col.out', 'money', { total: true, width: 180 }),
      extraColumn(t, 'last', 'ma.accs.col.last', 'date', { width: 155 }),
      extraColumn(t, 'n', 'ma.accs.col.n', 'int', { width: 110 }),
      extraColumn(t, 'rec', 'ma.accs.col.rec', 'date', { width: 135 }),
      extraColumn(t, 'diff', 'ma.accs.col.diff', 'money', { width: 160 }),
    ],
    [t],
  );
  return (
    <FirmGrid
      gridKey="ma.accs"
      countKey="ma.accs.count"
      columns={columns}
      visible={ACC_VISIBLE}
      sort={null}
      audit={false}
      fetchPage={fetchAccounts}
      loadValues={fetchAccountValues}
      exportRows={exportAccounts}
      rowKey={(a) => a.key}
      label={t('ma.dict.accs')}
      empty={t('ma.accs.empty')}
      icon="wallet"
      onOpen={(a) => windows.account(a.key)}
    />
  );
}
