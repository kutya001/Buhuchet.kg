'use client';

import {
  avgWageProblems,
  formatDateRu,
  formatSom,
  ipSelfRateCurrent,
  ipSelfRateProblems,
  ipSelfRateRound,
  ipSelfRateText,
  parseSom,
  pluralForm,
  type AvgWageField,
  type AvgWageProblem,
  type IpSelfRateField,
  type IpSelfRateProblem,
  type ListSort,
  type UiTextKey,
} from '@buhuchet/domain';
import { type AdminAvgWage, type AdminAvgWages, type AdminIpSelfRate } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  CheckRow,
  ChipMultiSelect,
  ConfirmDialog,
  DataGrid,
  EmptyState,
  Field,
  FormGrid,
  Icon,
  iconButtonClass,
  inputClass,
  MiniTable,
  Modal,
  Note,
  Pill,
  RecordChangedNotice,
  Tag,
  useToast,
  type ActionEntry,
  type GridColumn,
  type MiniRow,
} from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useEffectEvent, useId, useMemo, useState } from 'react';
import { localGridPage, type LocalColumn } from '../admin/subs-model';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { settled } from '../l10n/fail-text';
import { useErrorText, useFailText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { useGridLabels } from '../lists/grid-labels';
import { useListPage, type FetchListPage } from '../lists/use-list-page';
import { useViewSettings } from '../lists/view-settings';
import { useShell } from '../shell/context';
import {
  avgWagesQuery,
  createAvgWage,
  createIpSelfRate,
  deleteAvgWage,
  deleteIpSelfRate,
  updateAvgWage,
  updateIpSelfRate,
  useAvgWageRefresh,
} from './avg-wage-data';
import { DictHistory } from './dict-history-box';
import { ExportDialog, ImportDialog, IoBar } from './io-dialogs';

/*
 * Админка → «Справочники платформы» → «Среднемесячная зарплата» (доработки 04.12.2026, ТЗ «Доработки
 * 04.12.2026: взнос ИП за себя…», П5; прототип v192 admin/avg-wage.js: renderAvgWage, awDlg, awRateDlg,
 * DX.smz). Ставка взноса ИП за себя — блоком над списком; записи — общим списком, страницу собирает браузер
 * (записей около сотни, приходят одним ответом, как «Акты и редакции»).
 */

type Wage = AdminAvgWage;
type Rate = AdminIpSelfRate;
type Office = AdminAvgWages['offices'][number];
/** Окно записи: своя запись (правка) или образец «Значение на новый год». */
type WageSlot = { wage: Wage | null; base: Wage | null };

const GRID_KEY = 'pdicts.smz';
const COLUMN_KEYS = ['place', 'region', 'ugns', 'from', 'sum', 'full', 'source', 'verify', 'ips'];
const DEFAULT_SORT: ListSort = { key: 'region', dir: 'asc' };

/** УГНС записи краткими названиями через запятую (прототип awUgTxt). */
const officesText = (w: Wage, names: ReadonlyMap<string, string>) =>
  w.offices.map((code) => names.get(code) ?? code).join(', ');

/** «Полная средняя» целыми сомами; без неё — пусто. */
const fullText = (w: Wage) => (w.fullAmount === null ? '' : formatSom(w.fullAmount, 'auto'));
/** Сумма записи целыми сомами: «28 829»; без суммы — пусто. */
const sumText = (w: Wage) => (w.amount === null ? '' : formatSom(w.amount, 'auto'));

function wageColumns(t: Translate, names: ReadonlyMap<string, string>): GridColumn<Wage>[] {
  return [
    {
      key: 'place',
      label: t('pdicts.smz.col.place'),
      type: 'text',
      width: 200,
      text: (w) => w.place,
      cell: (w) => <span className="font-semibold">{w.place}</span>,
    },
    {
      key: 'region',
      label: t('pdicts.smz.col.region'),
      type: 'text',
      width: 170,
      text: (w) => w.region,
    },
    {
      key: 'ugns',
      label: t('pdicts.smz.col.ugns'),
      type: 'text',
      width: 260,
      text: (w) => officesText(w, names),
      emptyCell: true,
      cell: (w) =>
        w.offices.length ? (
          officesText(w, names)
        ) : (
          <span className="text-faint">{t('pdicts.smz.no_ugns')}</span>
        ),
    },
    {
      key: 'from',
      label: t('pdicts.smz.col.from'),
      type: 'date',
      width: 130,
      text: (w) => formatDateRu(w.from),
    },
    {
      key: 'sum',
      label: t('pdicts.smz.col.sum'),
      type: 'int',
      width: 130,
      numeric: true,
      text: sumText,
      emptyCell: true,
      cell: (w) =>
        w.amount === null ? (
          <span className="text-faint">{t('pdicts.smz.no_sum')}</span>
        ) : (
          <span className="tabular-nums">{sumText(w)}</span>
        ),
    },
    {
      key: 'full',
      label: t('pdicts.smz.col.full'),
      type: 'int',
      width: 150,
      numeric: true,
      text: fullText,
      emptyCell: true,
      cell: (w) =>
        w.fullAmount === null ? (
          <span className="text-faint">{t('pdicts.smz.full_same')}</span>
        ) : (
          <span className="tabular-nums">{fullText(w)}</span>
        ),
    },
    {
      key: 'source',
      label: t('pdicts.smz.col.source'),
      type: 'text',
      width: 260,
      text: (w) => w.source,
    },
    {
      key: 'verify',
      label: t('pdicts.smz.col.verify'),
      type: 'text',
      width: 120,
      text: (w) => t(w.verify ? 'pdicts.smz.verify.yes' : 'pdicts.smz.verify.no'),
      cell: (w) =>
        w.verify ? (
          <Pill tone="warn" icon="alert">
            {t('pdicts.smz.verify.yes')}
          </Pill>
        ) : (
          <Pill tone="ok" icon="check">
            {t('pdicts.smz.verify.no')}
          </Pill>
        ),
    },
    {
      key: 'ips',
      label: t('pdicts.smz.col.ips'),
      type: 'int',
      width: 90,
      numeric: true,
      text: (w) => String(w.ips),
    },
  ];
}

const SORT_VALUE: Record<string, (w: Wage) => number> = {
  from: (w) => Date.parse(w.from),
  sum: (w) => w.amount ?? -1,
  full: (w) => w.fullAmount ?? -1,
  ips: (w) => w.ips,
};

/** «+ Добавить» вкладки: запись, ставка, «Выгрузить» и «Загрузить» (прототип pdAdd `smz`). */
function useSmzAddRequest(run: (actionId: string) => void) {
  const { addRequest, clearAddRequest } = useShell();
  const request = addRequest?.moduleId === 'pdicts' ? addRequest : null;
  const start = useEffectEvent((actionId: string) => run(actionId));
  useEffect(() => {
    if (!request) return;
    start(request.actionId);
    clearAddRequest();
  }, [request, clearAddRequest]);
}

export function AvgWageTab() {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const client = useQueryClient();
  const refresh = useAvgWageRefresh();
  const tab = useQuery(avgWagesQuery);
  const names = useMemo(
    () => new Map((tab.data?.offices ?? []).map((o) => [o.code, o.shortName] as const)),
    [tab.data?.offices],
  );
  const columns = useMemo(() => wageColumns(t, names), [t, names]);
  const local = useMemo<LocalColumn<Wage>[]>(
    () => columns.map((c) => ({ key: c.key, text: c.text, sortValue: SORT_VALUE[c.key] })),
    [columns],
  );
  const labels = useGridLabels('pdicts.smz_count');
  const view = useViewSettings(GRID_KEY);
  const { search, clearSearch } = useShell();
  const fetchPage = useCallback<FetchListPage<Wage>>(
    async (params) => {
      const data = await client.fetchQuery({ ...avgWagesQuery, staleTime: Infinity });
      // ОТКЛОНЕНИЕ: docs/deviations.md#О-141 — список в браузере, без фильтров в заголовках.
      return localGridPage(data.items, params, local);
    },
    [client, local],
  );
  const list = useListPage({
    gridKey: GRID_KEY,
    columns,
    audit: false,
    defaultVisible: COLUMN_KEYS,
    settings: view.settings,
    defaultSort: DEFAULT_SORT,
    search,
    enabled: view.ready,
    fetchPage,
  });

  const [wageDlg, setWageDlg] = useState<DialogSlot<WageSlot> | null>(null);
  const [rateDlg, setRateDlg] = useState<DialogSlot<Rate | null> | null>(null);
  const [del, setDel] = useState<DialogSlot<Wage> | null>(null);
  const [io, setIo] = useState<DialogSlot<'export' | 'import'> | null>(null);
  const openWage = (wage: Wage | null, base: Wage | null = null) =>
    setWageDlg(openSlot<WageSlot>({ wage, base }));
  const openRate = (rate: Rate | null) => setRateDlg(openSlot<Rate | null>(rate));

  useSmzAddRequest((actionId) => {
    if (actionId === 'smz_wage') openWage(null);
    else if (actionId === 'smz_rate') openRate(null);
    else if (actionId === 'io_export') setIo(openSlot<'export' | 'import'>('export'));
    else if (actionId === 'io_import') setIo(openSlot<'export' | 'import'>('import'));
  });

  const remove = async (w: Wage) => {
    const res = await deleteAvgWage(w.key, w.version);
    if (!res.ok) return toast(errorText(res.error), { bad: true, icon: 'alert' });
    refresh();
    toast(t('pdicts.smz.deleted'), { icon: 'trash' });
  };

  const actions = (w: Wage): ActionEntry[] => [
    { id: 'edit', label: t('pdicts.smz.edit'), icon: 'edit', run: () => openWage(w) },
    {
      id: 'next',
      label: t('pdicts.smz.next_year'),
      icon: 'copy',
      sub: t('pdicts.smz.next_year_sub'),
      run: () => openWage(null, w),
    },
    { id: 'sep', separator: true },
    {
      id: 'delete',
      label: t('pdicts.smz.delete'),
      icon: 'trash',
      danger: true,
      run: () => setDel(openSlot(w)),
    },
  ];

  const data = tab.data;
  const warnings = data?.warnings;
  return (
    <div className="flex flex-col gap-3.5" data-smz-tab="">
      <Note icon="info">{t('pdicts.smz.note')}</Note>
      {warnings?.empty ? (
        <div data-smz-warn="empty">
          <Note tone="warn">
            {t(`pdicts.smz.warn_empty.${pluralForm(warnings.empty)}`, { n: warnings.empty })}
          </Note>
        </div>
      ) : null}
      {warnings?.nextYear ? (
        <div data-smz-warn="year">
          <Note tone="warn" icon="calendar">
            {t('pdicts.smz.warn_year', {
              date: formatDateRu(warnings.nextYear),
              year: warnings.nextYear.slice(0, 4),
            })}
          </Note>
        </div>
      ) : null}
      <RatesBox data={data} onOpen={openRate} />
      <Box
        title={t('pdicts.smz.box')}
        actions={
          <button
            type="button"
            className={buttonClass('default', 'sm')}
            onClick={() => openWage(null)}
            data-smz-add=""
          >
            <Icon name="plus" size="sm" />
            {t('pdicts.smz.add')}
          </button>
        }
      >
        <IoBar
          text={t('pdicts.smz.io')}
          onExport={() => setIo(openSlot<'export' | 'import'>('export'))}
          onImport={() => setIo(openSlot<'export' | 'import'>('import'))}
        />
        <DataGrid
          columns={columns}
          defaultVisible={COLUMN_KEYS}
          defaultSort={DEFAULT_SORT}
          settings={view.settings}
          onSettingsChange={view.save}
          onResetView={() => void view.reset()}
          data={view.ready ? list.data : undefined}
          onPageChange={list.setPage}
          error={list.error}
          errorText={list.errorText}
          errorTextOf={list.errorTextOf}
          onRetry={list.retry}
          search={search}
          onClearSearch={clearSearch}
          empty={<EmptyState icon="coins" title={t('grid.empty')} />}
          rowKey={(w) => w.key}
          titleKey="place"
          rowTone={(w) => (w.active ? undefined : 'muted')}
          label={t('pdicts.title.smz')}
          labels={labels}
          actions={actions}
          onOpen={(w) => openWage(w)}
        />
      </Box>
      <DictHistory dict="smz" />
      {wageDlg && data ? (
        <WageDialog
          key={`smz-wage-${wageDlg.n}`}
          open={wageDlg.open}
          onClose={() => setWageDlg(closeSlot)}
          wage={wageDlg.data.wage}
          base={wageDlg.data.base}
          tab={data}
        />
      ) : null}
      {rateDlg && data ? (
        <RateDialog
          key={`smz-rate-${rateDlg.n}`}
          open={rateDlg.open}
          onClose={() => setRateDlg(closeSlot)}
          rate={rateDlg.data}
          all={data.rates}
        />
      ) : null}
      {del ? (
        <ConfirmDialog
          key={`smz-del-${del.n}`}
          open={del.open}
          onClose={() => setDel(closeSlot)}
          title={t('pdicts.smz.delete_q', {
            place: del.data.place,
            date: formatDateRu(del.data.from),
          })}
          text={t('pdicts.smz.delete_text')}
          ok={t('pdicts.smz.delete')}
          danger
          onConfirm={() => void remove(del.data)}
        />
      ) : null}
      {io?.data === 'export' ? (
        <ExportDialog
          key={`smz-io-${io.n}`}
          dict="smz"
          open={io.open}
          onClose={() => setIo(closeSlot)}
        />
      ) : io ? (
        <ImportDialog
          key={`smz-io-${io.n}`}
          dict="smz"
          open={io.open}
          onClose={() => setIo(closeSlot)}
        />
      ) : null}
    </div>
  );
}

/**
 * Блок «Ставка взноса ИП за себя» (прототип renderAvgWage): ставки, сначала новые; у действующей сегодня —
 * метка «действует»; строка и карандаш открывают окно ставки. Ставок нет — предупреждение.
 */
function RatesBox({
  data,
  onOpen,
}: {
  data: AdminAvgWages | undefined;
  onOpen: (rate: Rate | null) => void;
}) {
  const t = useT();
  const rates = data?.rates ?? [];
  const current = data ? ipSelfRateCurrent(rates, data.today) : undefined;
  const rows: MiniRow[] = rates.map((r) => ({
    key: r.key,
    cells: {
      from: (
        <span className="inline-flex items-center gap-1.5">
          {formatDateRu(r.from)}
          {r === current ? <Tag>{t('pdicts.smz.rate_current')}</Tag> : null}
        </span>
      ),
      rate: (
        <b className="tabular-nums">{t('pdicts.smz.rate_pct', { rate: ipSelfRateText(r.rate) })}</b>
      ),
      basis: (
        <span>
          {r.basis || '—'}
          {r.verify ? (
            <>
              {' '}
              <Pill tone="warn" size="sm">
                {t('pdicts.smz.verify_pill')}
              </Pill>
            </>
          ) : null}
          {r.note ? <span className="block text-[12px] text-muted">{r.note}</span> : null}
        </span>
      ),
      edit: (
        <button
          type="button"
          className={iconButtonClass('sm')}
          aria-label={t('pdicts.smz.rate_edit', { date: formatDateRu(r.from) })}
          title={t('pdicts.smz.rate_edit', { date: formatDateRu(r.from) })}
          onClick={() => onOpen(r)}
          data-smz-rate-edit={r.key}
        >
          <Icon name="edit" size="sm" />
        </button>
      ),
    },
  }));
  return (
    <Box
      title={t('pdicts.smz.rate_box')}
      actions={
        <button
          type="button"
          className={buttonClass('default', 'sm')}
          onClick={() => onOpen(null)}
          data-smz-rate-add=""
        >
          <Icon name="plus" size="sm" />
          {t('pdicts.smz.rate_add')}
        </button>
      }
    >
      <div data-smz-rates="">
        {data && !rates.length ? (
          <Note tone="warn">{t('pdicts.smz.rate_none')}</Note>
        ) : (
          <MiniTable
            columns={[
              { key: 'from', label: t('pdicts.smz.rate_col.from'), width: 190 },
              { key: 'rate', label: t('pdicts.smz.rate_col.rate'), numeric: true, width: 90 },
              { key: 'basis', label: t('pdicts.smz.rate_col.basis') },
              { key: 'edit', label: '', actions: true, width: 44 },
            ]}
            rows={rows}
            empty={t('grid.empty')}
            label={t('pdicts.smz.rate_box')}
            onOpen={(key) => onOpen(rates.find((r) => r.key === key) ?? null)}
          />
        )}
      </div>
    </Box>
  );
}

/* ───────────── Окно записи ───────────── */

/** Поля окна записи, как их набрал администратор: сумма — строкой «28 829». */
interface WageForm {
  place: string;
  region: string;
  from: string;
  amount: string;
  fullAmount: string;
  source: string;
  note: string;
  offices: string[];
  verify: boolean;
}

/**
 * Поля окна (прототип awDlg): правка — значения записи; «Значение на новый год» — район, область и УГНС
 * образца с 1 января следующего за ним года; новая — с 1 января текущего года; «Сверить» отмечено у новой.
 */
function wageFormOf(wage: Wage | null, base: Wage | null, today: string): WageForm {
  const src = wage ?? base;
  const from = wage
    ? wage.from
    : base
      ? `${Number(base.from.slice(0, 4)) + 1}-01-01`
      : `${today.slice(0, 4)}-01-01`;
  return {
    place: src?.place ?? '',
    region: src?.region ?? '',
    from,
    amount: wage && wage.amount !== null ? formatSom(wage.amount, 'auto') : '',
    fullAmount: wage && wage.fullAmount !== null ? formatSom(wage.fullAmount, 'auto') : '',
    source: wage?.source ?? '',
    note: wage?.note ?? '',
    offices: [...(src?.offices ?? [])],
    verify: wage ? wage.verify : true,
  };
}

type WageErrors = Partial<Record<AvgWageField, { problem: AvgWageProblem; place?: string }>>;

/** Ошибка поля словами (прототип setErr awDlg): пусто — у района и даты свои тексты. */
function wageErrText(t: Translate, field: AvgWageField, e: WageErrors[AvgWageField]) {
  if (!e) return undefined;
  if (e.problem === 'required') return t(`pdicts.smz.err.required.${field}` as UiTextKey);
  if (e.problem === 'dup') return t('pdicts.smz.err.dup', { place: e.place ?? '' });
  return t(`pdicts.smz.err.${e.problem}`);
}

/** Сумма из поля: пусто — значения нет; иначе целые сомы (прототип `Math.round`), неверно — NaN. */
function wageAmount(raw: string): number | null {
  if (!raw.trim()) return null;
  const tyiyn = parseSom(raw);
  return tyiyn === null ? Number.NaN : Math.round(tyiyn / 100) * 100;
}

function WageDialog({
  open,
  onClose,
  wage,
  base,
  tab,
}: {
  open: boolean;
  onClose: () => void;
  wage: Wage | null;
  base: Wage | null;
  tab: AdminAvgWages;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const failText = useFailText();
  const client = useQueryClient();
  const refresh = useAvgWageRefresh();
  const id = useId();
  const [current, setCurrent] = useState(wage);
  const [form, setForm] = useState<WageForm>(() => wageFormOf(wage, base, tab.today));
  const [errors, setErrors] = useState<WageErrors>({});
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const [reloading, setReloading] = useState(false);

  const set = <K extends keyof WageForm>(field: K, value: WageForm[K]) => {
    setForm((f) => ({ ...f, [field]: value }));
    setDirty(true);
  };

  // УГНС: действующие и уже выбранные (прототип: `u.active || st.ug.has(u.id)`).
  const offices = useMemo(
    () => tab.offices.filter((o: Office) => o.active || form.offices.includes(o.code)),
    [tab.offices, form.offices],
  );

  const reload = async () => {
    if (!current) return;
    setReloading(true);
    const [fresh, failure] = await settled(
      client
        .fetchQuery({ ...avgWagesQuery, staleTime: 0 })
        .then((d) => d.items.find((w) => w.key === current.key) ?? null),
    );
    setReloading(false);
    if (!fresh) return toast(failText(failure), { bad: true });
    setCurrent(fresh);
    setForm(wageFormOf(fresh, null, tab.today));
    setErrors({});
    setDirty(false);
    setChanged(false);
  };

  const save = async () => {
    const amount = wageAmount(form.amount);
    const fullAmount = wageAmount(form.fullAmount);
    const value = {
      key: current?.key ?? '',
      place: form.place.trim(),
      region: form.region.trim(),
      offices: form.offices,
      from: form.from,
      amount: Number.isNaN(amount) ? -1 : amount,
      fullAmount: Number.isNaN(fullAmount) ? -1 : fullAmount,
      source: form.source.trim(),
      note: form.note.trim(),
      verify: form.verify,
      active: current?.active ?? true,
    };
    const found = avgWageProblems(value, {
      all: tab.items,
      offices: new Set(tab.offices.map((o) => o.code)),
    });
    const shownErrors: WageErrors = {};
    for (const [field, problem] of Object.entries(found) as [AvgWageField, AvgWageProblem][]) {
      const dup =
        problem === 'dup'
          ? tab.items.find(
              (x) =>
                x.key !== value.key &&
                x.from === value.from &&
                x.offices.some((o) => value.offices.includes(o)),
            )
          : undefined;
      shownErrors[field] = { problem, place: dup?.place };
    }
    setErrors(shownErrors);
    if (Object.keys(shownErrors).length) return;
    const { key: _key, ...fields } = value;
    setBusy(true);
    const res = current
      ? await updateAvgWage(current.key, { ...fields, version: current.version })
      : await createAvgWage(fields);
    setBusy(false);
    if (res.ok) {
      refresh();
      onClose();
      return toast(t('pdicts.smz.saved'), { icon: 'check' });
    }
    if (res.error.code === 'record_changed') return setChanged(true);
    const d = res.error.details as
      { field?: unknown; problem?: unknown; place?: unknown } | undefined;
    if (res.error.code === 'smz_invalid' && typeof d?.field === 'string') {
      return setErrors({
        [d.field as AvgWageField]: {
          problem: d.problem as AvgWageProblem,
          place: typeof d.place === 'string' ? d.place : undefined,
        },
      });
    }
    toast(errorText(res.error), { bad: true, icon: 'alert' });
  };

  const text = (
    field: 'place' | 'region' | 'source',
    label: string,
    opts: { required?: boolean; full?: boolean; placeholder?: string } = {},
  ) => (
    <Field
      id={`${id}-${field}`}
      label={label}
      required={opts.required}
      full={opts.full}
      error={wageErrText(t, field, errors[field])}
    >
      {(c) => (
        <input
          {...c}
          value={form[field]}
          onChange={(e) => set(field, e.target.value)}
          placeholder={opts.placeholder}
          className={inputClass()}
          data-smz-field={field}
        />
      )}
    </Field>
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="mid"
      title={t(wage ? 'pdicts.smz.dlg_title' : 'pdicts.smz.dlg_new')}
      sub={t('pdicts.smz.dlg_sub')}
      dirty={dirty}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            className={buttonClass('cta')}
            disabled={busy || changed}
            onClick={() => void save()}
            data-smz-save=""
          >
            {t('btn.save')}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5" data-smz-dialog="">
        {changed ? (
          <RecordChangedNotice
            message={t('err.record_changed')}
            reloadLabel={t('form.reload')}
            onReload={() => void reload()}
            reloading={reloading}
          />
        ) : null}
        <FormGrid>
          {text('place', t('pdicts.smz.col.place'), {
            required: true,
            placeholder: t('pdicts.smz.ph.place'),
          })}
          {text('region', t('pdicts.smz.col.region'), { placeholder: t('pdicts.smz.ph.region') })}
          <Field
            id={`${id}-from`}
            label={t('pdicts.smz.col.from')}
            required
            hint={t('pdicts.smz.hint.from')}
            error={wageErrText(t, 'from', errors.from)}
          >
            {(c) => (
              <input
                {...c}
                type="date"
                value={form.from}
                onChange={(e) => set('from', e.target.value)}
                className={inputClass()}
                data-smz-field="from"
              />
            )}
          </Field>
          <Field
            id={`${id}-amount`}
            label={t('pdicts.smz.col.sum')}
            hint={t('pdicts.smz.hint.sum')}
            error={wageErrText(t, 'amount', errors.amount)}
          >
            {(c) => (
              <input
                {...c}
                inputMode="decimal"
                value={form.amount}
                onChange={(e) => set('amount', e.target.value)}
                placeholder={t('pdicts.smz.ph.sum')}
                className={`${inputClass()} tabular-nums`}
                data-smz-field="amount"
              />
            )}
          </Field>
          {text('source', t('pdicts.smz.col.source'), { full: true })}
          <Field
            id={`${id}-full`}
            label={t('pdicts.smz.f.full')}
            hint={t('pdicts.smz.hint.full')}
            error={wageErrText(t, 'fullAmount', errors.fullAmount)}
          >
            {(c) => (
              <input
                {...c}
                inputMode="decimal"
                value={form.fullAmount}
                onChange={(e) => set('fullAmount', e.target.value)}
                placeholder={t('pdicts.smz.ph.full')}
                className={`${inputClass()} tabular-nums`}
                data-smz-field="fullAmount"
              />
            )}
          </Field>
          <Field
            id={`${id}-note`}
            label={t('pdicts.smz.f.note')}
            full
            error={wageErrText(t, 'note', errors.note)}
          >
            {(c) => (
              <textarea
                {...c}
                rows={2}
                value={form.note}
                onChange={(e) => set('note', e.target.value)}
                className={`${inputClass({ multiline: true })} min-h-[52px]`}
                data-smz-field="note"
              />
            )}
          </Field>
          <Field
            id={`${id}-offices`}
            label={t('pdicts.smz.col.ugns')}
            full
            hint={t('pdicts.smz.hint.ugns')}
            error={wageErrText(t, 'offices', errors.offices)}
          >
            {(c) => (
              <div data-smz-field="offices">
                <ChipMultiSelect
                  id={c.id}
                  describedBy={c['aria-describedby']}
                  label={t('pdicts.smz.col.ugns')}
                  options={offices.map((o) => ({ value: o.code, label: o.shortName }))}
                  value={form.offices}
                  onChange={(v) => set('offices', v)}
                />
              </div>
            )}
          </Field>
          <div data-full="" className="col-span-full">
            <CheckRow
              kind="check"
              checked={form.verify}
              onChange={(v) => set('verify', v)}
              label={t('pdicts.smz.f.verify')}
              plain
              compact
              data-smz-field="verify"
            />
          </div>
        </FormGrid>
      </div>
    </Modal>
  );
}

/* ───────────── Окно ставки ───────────── */

interface RateForm {
  from: string;
  rate: string;
  basis: string;
  note: string;
  verify: boolean;
}

const rateFormOf = (r: Rate | null): RateForm => ({
  from: r?.from ?? '',
  rate: r ? ipSelfRateText(r.rate) : '',
  basis: r?.basis ?? '',
  note: r?.note ?? '',
  verify: r?.verify ?? false,
});

type RateErrors = Partial<Record<IpSelfRateField, IpSelfRateProblem>>;

/** Ошибка поля ставки словами (прототип setErr awRateDlg). */
function rateErrText(t: Translate, p: IpSelfRateProblem | undefined) {
  if (!p) return undefined;
  if (p === 'required') return t('pdicts.smz.err.required.from');
  if (p === 'dup') return t('pdicts.smz.err.rate_dup');
  return t(`pdicts.smz.err.${p}`);
}

/**
 * Окно ставки взноса ИП за себя (прототип awRateDlg): «Действует с», ставка в процентах, основание,
 * примечание, «Сверить»; «Удалить» — у сохранённой, когда ставок больше одной (прототип удаляет без
 * вопроса).
 */
function RateDialog({
  open,
  onClose,
  rate,
  all,
}: {
  open: boolean;
  onClose: () => void;
  rate: Rate | null;
  all: readonly Rate[];
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const failText = useFailText();
  const client = useQueryClient();
  const refresh = useAvgWageRefresh();
  const id = useId();
  const [current, setCurrent] = useState(rate);
  const [form, setForm] = useState<RateForm>(() => rateFormOf(rate));
  const [errors, setErrors] = useState<RateErrors>({});
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const [reloading, setReloading] = useState(false);

  const set = <K extends keyof RateForm>(field: K, value: RateForm[K]) => {
    setForm((f) => ({ ...f, [field]: value }));
    setDirty(true);
  };

  const reload = async () => {
    if (!current) return;
    setReloading(true);
    const [fresh, failure] = await settled(
      client
        .fetchQuery({ ...avgWagesQuery, staleTime: 0 })
        .then((d) => d.rates.find((r) => r.key === current.key) ?? null),
    );
    setReloading(false);
    if (!fresh) return toast(failText(failure), { bad: true });
    setCurrent(fresh);
    setForm(rateFormOf(fresh));
    setErrors({});
    setDirty(false);
    setChanged(false);
  };

  const failed = (error: { code: string; details?: unknown; message: string }) => {
    if (error.code === 'record_changed') return setChanged(true);
    const d = error.details as { field?: unknown; problem?: unknown } | undefined;
    if (error.code === 'smz_invalid' && typeof d?.field === 'string') {
      const problem = d.problem === 'rate_dup' ? 'dup' : (d.problem as IpSelfRateProblem);
      return setErrors({ [d.field as IpSelfRateField]: problem });
    }
    toast(errorText(error), { bad: true, icon: 'alert' });
  };

  const save = async () => {
    const parsed = Number(form.rate.replace(/[\s\u00a0]/g, '').replace(',', '.'));
    const value = {
      key: current?.key ?? '',
      from: form.from,
      rate: form.rate.trim() && Number.isFinite(parsed) ? ipSelfRateRound(parsed) : Number.NaN,
      basis: form.basis.trim(),
      note: form.note.trim(),
      verify: form.verify,
    };
    const found = ipSelfRateProblems(value, all);
    setErrors(found);
    if (Object.keys(found).length) return;
    const { key: _key, ...fields } = value;
    setBusy(true);
    const res = current
      ? await updateIpSelfRate(current.key, { ...fields, version: current.version })
      : await createIpSelfRate(fields);
    setBusy(false);
    if (!res.ok) return failed(res.error);
    refresh();
    onClose();
    toast(t('pdicts.smz.saved'), { icon: 'check' });
  };

  const remove = async () => {
    if (!current) return;
    setBusy(true);
    const res = await deleteIpSelfRate(current.key, current.version);
    setBusy(false);
    if (!res.ok) return failed(res.error);
    refresh();
    onClose();
    toast(t('pdicts.smz.deleted'), { icon: 'trash' });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      title={t(rate ? 'pdicts.smz.rate_title' : 'pdicts.smz.rate_new')}
      sub={t('pdicts.smz.dlg_sub')}
      dirty={dirty}
      footer={
        <>
          {current && all.length > 1 ? (
            <button
              type="button"
              className={buttonClass('dangerOutline')}
              disabled={busy || changed}
              onClick={() => void remove()}
              data-smz-rate-delete=""
            >
              <Icon name="trash" size="sm" />
              {t('pdicts.smz.delete')}
            </button>
          ) : null}
          <div className="grow" />
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            className={buttonClass('cta')}
            disabled={busy || changed}
            onClick={() => void save()}
            data-smz-rate-save=""
          >
            {t('btn.save')}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5" data-smz-rate-dialog="">
        {changed ? (
          <RecordChangedNotice
            message={t('err.record_changed')}
            reloadLabel={t('form.reload')}
            onReload={() => void reload()}
            reloading={reloading}
          />
        ) : null}
        <FormGrid>
          <Field
            id={`${id}-from`}
            label={t('pdicts.smz.rate_col.from')}
            required
            error={rateErrText(t, errors.from)}
          >
            {(c) => (
              <input
                {...c}
                type="date"
                value={form.from}
                onChange={(e) => set('from', e.target.value)}
                className={inputClass()}
                data-smz-rate-field="from"
              />
            )}
          </Field>
          <Field
            id={`${id}-rate`}
            label={t('pdicts.smz.f.rate')}
            required
            error={rateErrText(t, errors.rate)}
          >
            {(c) => (
              <input
                {...c}
                inputMode="decimal"
                value={form.rate}
                onChange={(e) => set('rate', e.target.value)}
                placeholder={t('pdicts.smz.ph.rate')}
                className={`${inputClass()} tabular-nums`}
                data-smz-rate-field="rate"
              />
            )}
          </Field>
          <Field
            id={`${id}-basis`}
            label={t('pdicts.smz.rate_col.basis')}
            full
            error={rateErrText(t, errors.basis)}
          >
            {(c) => (
              <input
                {...c}
                value={form.basis}
                onChange={(e) => set('basis', e.target.value)}
                placeholder={t('pdicts.smz.ph.basis')}
                className={inputClass()}
                data-smz-rate-field="basis"
              />
            )}
          </Field>
          <Field
            id={`${id}-note`}
            label={t('pdicts.smz.f.note')}
            full
            error={rateErrText(t, errors.note)}
          >
            {(c) => (
              <textarea
                {...c}
                rows={2}
                value={form.note}
                onChange={(e) => set('note', e.target.value)}
                className={`${inputClass({ multiline: true })} min-h-[52px]`}
                data-smz-rate-field="note"
              />
            )}
          </Field>
          <div data-full="" className="col-span-full">
            <CheckRow
              kind="check"
              checked={form.verify}
              onChange={(v) => set('verify', v)}
              label={t('pdicts.smz.f.verify_short')}
              plain
              compact
              data-smz-rate-field="verify"
            />
          </div>
        </FormGrid>
      </div>
    </Modal>
  );
}
