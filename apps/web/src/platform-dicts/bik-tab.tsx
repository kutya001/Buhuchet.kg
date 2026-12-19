'use client';

import {
  BIK_ACTIVE,
  BIK_CLOSED,
  BIK_FIELD_MAX,
  BIK_KINDS,
  BIK_NEW_KIND,
  BIK_STATUSES,
  bikProblems,
  bikProvider,
  pluralForm,
  type BikField,
  type BikKind,
  type BikProblem,
  type BikStatus,
  type ListSort,
  type UiTextKey,
} from '@buhuchet/domain';
import type { AdminBik, AdminBikList } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  DataGrid,
  EmptyState,
  Field,
  FormGrid,
  Icon,
  inputClass,
  Modal,
  Note,
  Plate,
  Plates,
  RecordChangedNotice,
  useToast,
  type ActionEntry,
  type GridColumn,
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
import { BikStatusPill } from '../money/bik-field';
import { useShell } from '../shell/context';
import { bikListQuery, createBik, updateBik, useBikRefresh } from './bik-data';
import { DictHistory } from './dict-history-box';
import { ExportDialog, ImportDialog, IoBar } from './io-dialogs';

/*
 * Админка → «Справочники платформы» → «БИК банков» (доработки 19.12.2026, ТЗ «Доработки 19.12.2026: …», П5;
 * прототип v107–v108 admin/platform-dicts-bik.js: renderBik, bikDlg). Ведёт администратор платформы; удалить
 * БИК нельзя — только «Закрыт». Записи — общим списком, страницу собирает браузер (около 300 БИК приходят
 * одним ответом, как «Среднемесячная зарплата»).
 */

type Bik = AdminBik;
type Bank = AdminBikList['banks'][number];
/** Окно: новый БИК, правка или «Закрыть БИК» (статус «Закрыт» уже выбран, кнопка красная). */
type BikSlot = { bik: Bik | null; close: boolean };

const GRID_KEY = 'pdicts.bik';
const COLUMN_KEYS = ['bik', 'name', 'kind', 'bank', 'status', 'successor', 'address'];
const DEFAULT_SORT: ListSort = { key: 'bik', dir: 'asc' };
/** Статусы окна (прототип `BIK_ST`): «не указан» — только у записи, где НБКР его не указал. */
const DIALOG_STATUSES = BIK_STATUSES.filter((s) => s !== '');
/** Плашка «С ограничениями или приостановлено»: «Введены ограничения» и «Приостановлен». */
const BIK_LIMITED = BIK_STATUSES.filter((s) => s && s !== BIK_ACTIVE && s !== BIK_CLOSED);

/** Провайдер БИК: по полю «Банк», иначе по «Коду банка в БИК» (прототип `bikProv`). */
const providerOf = (x: Bik, banks: readonly Bank[]) => bikProvider(x, banks);

function bikColumns(t: Translate, banks: readonly Bank[]): GridColumn<Bik>[] {
  const statusText = (x: Bik) => x.status || t('pdicts.bik.status.none');
  return [
    {
      key: 'bik',
      label: t('pdicts.bik.col.bik'),
      type: 'text',
      width: 100,
      text: (x) => x.bik,
      cell: (x) => <span className="font-mono">{x.bik}</span>,
    },
    {
      key: 'name',
      label: t('pdicts.bik.col.name'),
      type: 'text',
      width: 330,
      text: (x) => x.name,
      cell: (x) => <span className="font-semibold">{x.name}</span>,
    },
    {
      key: 'kind',
      label: t('pdicts.bik.col.kind'),
      type: 'text',
      width: 150,
      text: (x) => x.kind,
    },
    {
      key: 'bank',
      label: t('pdicts.bik.col.bank'),
      type: 'text',
      width: 190,
      text: (x) => providerOf(x, banks)?.name ?? '',
      emptyCell: true,
      cell: (x) => providerOf(x, banks)?.name ?? <span className="text-faint">—</span>,
    },
    {
      key: 'status',
      label: t('pdicts.bik.col.status'),
      type: 'text',
      width: 180,
      text: statusText,
      cell: (x) => <BikStatusPill status={x.status} empty={t('pdicts.bik.status.none')} />,
    },
    {
      key: 'successor',
      label: t('pdicts.bik.col.successor'),
      type: 'text',
      width: 130,
      text: (x) => x.successor ?? '',
      cell: (x) => <span className="font-mono">{x.successor ?? ''}</span>,
    },
    {
      key: 'address',
      label: t('pdicts.bik.col.address'),
      type: 'text',
      width: 320,
      text: (x) => x.address,
    },
    {
      key: 'swift',
      label: t('pdicts.bik.col.swift'),
      type: 'text',
      width: 120,
      text: (x) => x.swift,
      cell: (x) => <span className="font-mono">{x.swift}</span>,
    },
    {
      key: 'used',
      label: t('pdicts.bik.col.used'),
      type: 'int',
      width: 120,
      numeric: true,
      text: (x) => String(x.used),
    },
  ];
}

const SORT_VALUE: Record<string, (x: Bik) => number> = {
  bik: (x) => Number(x.bik),
  used: (x) => x.used,
};

/** «+ Добавить» вкладки: «БИК», «Выгрузить» и «Загрузить» (прототип pdAdd `bik`). */
function useBikAddRequest(run: (actionId: string) => void) {
  const { addRequest, clearAddRequest } = useShell();
  const request = addRequest?.moduleId === 'pdicts' ? addRequest : null;
  const start = useEffectEvent((actionId: string) => run(actionId));
  useEffect(() => {
    if (!request) return;
    start(request.actionId);
    clearAddRequest();
  }, [request, clearAddRequest]);
}

export function BikTab() {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const client = useQueryClient();
  const refresh = useBikRefresh();
  const tab = useQuery(bikListQuery);
  const banks = useMemo(() => tab.data?.banks ?? [], [tab.data?.banks]);
  const columns = useMemo(() => bikColumns(t, banks), [t, banks]);
  const local = useMemo<LocalColumn<Bik>[]>(
    () => columns.map((c) => ({ key: c.key, text: c.text, sortValue: SORT_VALUE[c.key] })),
    [columns],
  );
  const labels = useGridLabels('pdicts.bik_count');
  const view = useViewSettings(GRID_KEY);
  const { search, clearSearch } = useShell();
  const fetchPage = useCallback<FetchListPage<Bik>>(
    async (params) => {
      const data = await client.fetchQuery({ ...bikListQuery, staleTime: Infinity });
      // ОТКЛОНЕНИЕ: docs/deviations.md#О-196 — список в браузере, без фильтров в заголовках (как О-141).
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

  const [dlg, setDlg] = useState<DialogSlot<BikSlot> | null>(null);
  const [io, setIo] = useState<DialogSlot<'export' | 'import'> | null>(null);
  const open = (bik: Bik | null, close = false) => setDlg(openSlot<BikSlot>({ bik, close }));

  useBikAddRequest((actionId) => {
    if (actionId === 'bik') open(null);
    else if (actionId === 'io_export') setIo(openSlot<'export' | 'import'>('export'));
    else if (actionId === 'io_import') setIo(openSlot<'export' | 'import'>('import'));
  });

  /** «Сделать активным» (прототип): сразу, без окна; запись изменили — перечитать и сказать. */
  const activate = async (x: Bik) => {
    const res = await updateBik(x.bik, {
      swift: x.swift,
      kind: x.kind,
      name: x.name,
      address: x.address,
      status: BIK_ACTIVE,
      successor: x.successor ?? '',
      bankCode: x.bankCode ?? '',
      version: x.version,
    });
    refresh();
    if (!res.ok) return toast(errorText(res.error), { bad: true, icon: 'alert' });
    toast(t('pdicts.bik.activated'), { icon: 'check' });
  };

  const actions = (x: Bik): ActionEntry[] => [
    { id: 'edit', label: t('pdicts.bik.act.edit'), icon: 'edit', run: () => open(x) },
    { id: 'sep', separator: true },
    x.status !== BIK_CLOSED
      ? {
          id: 'close',
          label: t('pdicts.bik.act.close'),
          icon: 'ban',
          danger: true,
          sub: t('pdicts.bik.act.close_sub'),
          run: () => open(x, true),
        }
      : {
          id: 'activate',
          label: t('pdicts.bik.act.activate'),
          icon: 'check',
          run: () => void activate(x),
        },
  ];

  const items = tab.data?.items ?? [];
  const count = (...s: BikStatus[]) => items.filter((x) => s.includes(x.status)).length;
  return (
    <div className="flex flex-col gap-3.5" data-bik-tab="">
      <Note icon="info">{t('pdicts.bik.note')}</Note>
      <Plates>
        <Plate
          id="k1"
          icon="list"
          color="blue"
          label={t('pdicts.bik.plate.total')}
          value={String(items.length)}
        />
        <Plate
          id="k2"
          icon="check"
          color="green"
          label={t('pdicts.bik.plate.active')}
          value={String(count(BIK_ACTIVE))}
        />
        <Plate
          id="k3"
          icon="alert"
          color="yellow"
          label={t('pdicts.bik.plate.restricted')}
          value={String(count(...BIK_LIMITED))}
        />
        <Plate
          id="k4"
          icon="ban"
          color="red"
          label={t('pdicts.bik.plate.closed')}
          value={String(count(BIK_CLOSED))}
        />
      </Plates>
      <Box
        title={t('pdicts.title.bik')}
        actions={
          <button
            type="button"
            className={buttonClass('default', 'sm')}
            onClick={() => open(null)}
            data-bik-add=""
          >
            <Icon name="plus" size="sm" />
            {t('pdicts.add.bik')}
          </button>
        }
      >
        <IoBar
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
          empty={<EmptyState icon="list" title={t('grid.empty')} />}
          rowKey={(x) => x.bik}
          titleKey="name"
          rowTone={(x) => (x.status === BIK_CLOSED ? 'muted' : undefined)}
          label={t('pdicts.title.bik')}
          labels={labels}
          actions={actions}
          onOpen={(x) => open(x)}
        />
      </Box>
      <DictHistory dict="bik" />
      {dlg && tab.data ? (
        <BikDialog
          key={`bik-${dlg.n}`}
          open={dlg.open}
          onClose={() => setDlg(closeSlot)}
          bik={dlg.data.bik}
          close={dlg.data.close}
          tab={tab.data}
        />
      ) : null}
      {io?.data === 'export' ? (
        <ExportDialog
          key={`bik-io-${io.n}`}
          dict="bik"
          open={io.open}
          onClose={() => setIo(closeSlot)}
        />
      ) : io ? (
        <ImportDialog
          key={`bik-io-${io.n}`}
          dict="bik"
          open={io.open}
          onClose={() => setIo(closeSlot)}
        />
      ) : null}
    </div>
  );
}

/* ───────────── Окно БИК ───────────── */

interface BikFormState {
  bik: string;
  kind: BikKind;
  name: string;
  address: string;
  status: BikStatus;
  successor: string;
  bankCode: string;
  swift: string;
}

/** Поля окна (прототип bikDlg): новая запись — «Филиал банка», «Активный»; «Закрыть БИК» — статус «Закрыт». */
function formOf(x: Bik | null, close: boolean): BikFormState {
  return {
    bik: x?.bik ?? '',
    kind: x?.kind ?? BIK_NEW_KIND,
    name: x?.name ?? '',
    address: x?.address ?? '',
    status: close ? BIK_CLOSED : x ? x.status : BIK_ACTIVE,
    successor: x?.successor ?? '',
    bankCode: x?.bankCode ?? '',
    swift: x?.swift ?? '',
  };
}

type BikErrors = Partial<Record<BikField, BikProblem>>;

/** Ошибка поля словами (прототип setErr bikDlg): длиннее предела — «до N знаков». */
function bikErrText(t: Translate, field: BikField, problem: BikProblem | undefined) {
  if (!problem) return undefined;
  if (problem === 'too_long') {
    const max: Partial<Record<BikField, number>> = BIK_FIELD_MAX;
    return t('pdicts.bik.err.too_long', { n: max[field] ?? 0 });
  }
  const name = field === 'bankCode' ? 'bank_code' : field;
  return t(`pdicts.bik.err.${name}.${problem}` as UiTextKey);
}

function BikDialog({
  open,
  onClose,
  bik,
  close,
  tab,
}: {
  open: boolean;
  onClose: () => void;
  bik: Bik | null;
  close: boolean;
  tab: AdminBikList;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const failText = useFailText();
  const client = useQueryClient();
  const refresh = useBikRefresh();
  const id = useId();
  const [current, setCurrent] = useState(bik);
  const [form, setForm] = useState<BikFormState>(() => formOf(bik, close));
  const [errors, setErrors] = useState<BikErrors>({});
  const [dirty, setDirty] = useState(close);
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const [reloading, setReloading] = useState(false);

  const set = <K extends keyof BikFormState>(field: K, value: BikFormState[K]) => {
    setForm((f) => ({ ...f, [field]: value }));
    setDirty(true);
  };

  // Провайдеры — банки: действующие и уже выбранный (прототип: `b.active || x.bank === b.code`).
  const banks = tab.banks.filter(
    (b) => b.kind === 'bank' && (b.active || b.code === current?.bankCode),
  );
  const statuses: readonly BikStatus[] =
    form.status === '' ? [...DIALOG_STATUSES, ''] : DIALOG_STATUSES;

  const reload = async () => {
    if (!current) return;
    setReloading(true);
    const [fresh, failure] = await settled(
      client
        .fetchQuery({ ...bikListQuery, staleTime: 0 })
        .then((d) => d.items.find((x) => x.bik === current.bik) ?? null),
    );
    setReloading(false);
    if (!fresh) return toast(failText(failure), { bad: true });
    setCurrent(fresh);
    setForm(formOf(fresh, close));
    setErrors({});
    setDirty(close);
    setChanged(false);
  };

  const save = async () => {
    const value = {
      bik: current ? current.bik : form.bik.trim(),
      swift: form.swift.trim().toUpperCase(),
      kind: form.kind,
      name: form.name.trim(),
      address: form.address.trim(),
      status: form.status,
      successor: form.successor.trim(),
      bankCode: form.bankCode,
      note: current?.note ?? '',
    };
    const found = bikProblems(value, {
      all: tab.items,
      isNew: !current,
      banks: new Set(tab.banks.map((b) => b.code)),
    });
    setErrors(found);
    if (Object.keys(found).length) return;
    const { bik: code, note: _note, ...fields } = value;
    setBusy(true);
    const res = current
      ? await updateBik(current.bik, { ...fields, version: current.version })
      : await createBik({ ...fields, bik: code });
    setBusy(false);
    if (res.ok) {
      const done = res.data as { changed?: unknown } | null;
      refresh();
      onClose();
      if (done?.changed === false) return toast(t('pdicts.bik.no_changes'));
      return toast(t(close ? 'pdicts.bik.closed' : 'pdicts.bik.saved'), { icon: 'check' });
    }
    if (res.error.code === 'record_changed') return setChanged(true);
    const d = res.error.details as { field?: unknown; problem?: unknown } | undefined;
    if (res.error.code === 'bik_invalid' && typeof d?.field === 'string') {
      const field = d.field as BikField;
      if (field !== 'note') return setErrors({ [field]: d.problem as BikProblem });
    }
    toast(errorText(res.error), { bad: true, icon: 'alert' });
  };

  const text = (
    field: 'name' | 'address' | 'successor' | 'swift',
    label: string,
    opts: {
      required?: boolean;
      full?: boolean;
      placeholder?: string;
      hint?: string;
      mono?: boolean;
      max?: number;
      numeric?: boolean;
    } = {},
  ) => (
    <Field
      id={`${id}-${field}`}
      label={label}
      required={opts.required}
      full={opts.full}
      hint={opts.hint}
      error={bikErrText(t, field, errors[field])}
    >
      {(c) => (
        <input
          {...c}
          value={form[field]}
          onChange={(e) => set(field, e.target.value)}
          placeholder={opts.placeholder}
          maxLength={opts.max}
          inputMode={opts.numeric ? 'numeric' : undefined}
          className={`${inputClass()}${opts.mono ? ' font-mono' : ''}`}
          data-bik-field={field}
        />
      )}
    </Field>
  );

  const used = current?.used ?? 0;
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="mid"
      title={
        close && current
          ? t('pdicts.bik.dlg.close', { bik: current.bik })
          : current
            ? t('pdicts.bik.dlg.edit', { bik: current.bik })
            : t('pdicts.bik.dlg.new')
      }
      sub={current ? current.name : t('pdicts.bik.dlg.sub_new')}
      dirty={dirty}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            className={buttonClass(close ? 'danger' : 'cta')}
            disabled={busy || changed}
            onClick={() => void save()}
            data-bik-save=""
          >
            {t(close ? 'pdicts.bik.btn.close' : 'btn.save')}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5" data-bik-dialog="">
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
            id={`${id}-bik`}
            label={t('pdicts.bik.col.bik')}
            required
            hint={t(current ? 'pdicts.bik.f.bik_hint_edit' : 'pdicts.bik.f.bik_hint_new')}
            error={bikErrText(t, 'bik', errors.bik)}
          >
            {(c) => (
              <input
                {...c}
                value={current ? current.bik : form.bik}
                onChange={(e) => set('bik', e.target.value)}
                disabled={!!current}
                inputMode="numeric"
                maxLength={6}
                placeholder="124001"
                className={`${inputClass()} font-mono`}
                data-bik-field="bik"
              />
            )}
          </Field>
          <Field id={`${id}-kind`} label={t('pdicts.bik.col.kind')}>
            {(c) => (
              <select
                {...c}
                value={form.kind}
                onChange={(e) => set('kind', e.target.value as BikKind)}
                className={`${inputClass()} cursor-pointer`}
                data-bik-field="kind"
              >
                {BIK_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {text('name', t('pdicts.bik.col.name'), {
            required: true,
            full: true,
            placeholder: t('pdicts.bik.f.name_placeholder'),
          })}
          {text('address', t('pdicts.bik.col.address'), { full: true })}
          <Field id={`${id}-status`} label={t('pdicts.bik.col.status')}>
            {(c) => (
              <select
                {...c}
                value={form.status}
                onChange={(e) => set('status', e.target.value as BikStatus)}
                className={`${inputClass()} cursor-pointer`}
                data-bik-field="status"
              >
                {statuses.map((s) => (
                  <option key={s || 'none'} value={s}>
                    {s || t('pdicts.bik.status.none')}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {text('successor', t('pdicts.bik.col.successor'), {
            hint: t('pdicts.bik.f.successor_hint'),
            mono: true,
            max: 6,
            numeric: true,
          })}
          <Field
            id={`${id}-bank`}
            label={t('pdicts.bik.col.bank')}
            hint={t('pdicts.bik.f.bank_hint')}
            error={bikErrText(t, 'bankCode', errors.bankCode)}
          >
            {(c) => (
              <select
                {...c}
                value={form.bankCode}
                onChange={(e) => set('bankCode', e.target.value)}
                className={`${inputClass()} cursor-pointer`}
                data-bik-field="bank"
              >
                <option value="">{t('pdicts.bik.f.no_bank')}</option>
                {banks.map((b) => (
                  <option key={b.code} value={b.code}>
                    {b.bikCode ? `${b.name} · ${b.bikCode}` : b.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {text('swift', t('pdicts.bik.col.swift'), { mono: true, max: 11 })}
        </FormGrid>
        {used ? (
          <div data-bik-used="">
            <Note tone="warn" icon="alert">
              {t(`pdicts.bik.used.${pluralForm(used)}`, { n: used })}
            </Note>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
