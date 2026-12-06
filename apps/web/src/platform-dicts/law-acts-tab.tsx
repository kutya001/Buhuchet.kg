'use client';

import {
  lawActProblems,
  lawCanMove,
  lawEditionDate,
  lawEditionText,
  lawHttps,
  LAW_LIMITS,
  pluralForm,
  type LawActField,
  type LawActValue,
  type LawProblem,
  type UiTextKey,
} from '@buhuchet/domain';
import { AdminLawActMoved, AdminLawActSaved, type AdminLawAct } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  ConfirmDialog,
  DataGrid,
  EmptyState,
  Field,
  FormGrid,
  Icon,
  inputClass,
  Modal,
  Note,
  Pill,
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
import { useShell } from '../shell/context';
import { DictHistory } from './dict-history-box';
import { ExportDialog, ImportDialog, IoBar } from './io-dialogs';
import {
  createLawAct,
  deleteLawAct,
  lawActsQuery,
  moveLawAct,
  updateLawAct,
  useLawRefresh,
} from './law-data';
import { openLawUrl } from './law-list';
import { LawAnchor } from './law-ui';

/*
 * Админка → «Справочники платформы» → «Акты и редакции» (доработки 30.11.2026, ТЗ «Ссылки на закон у
 * налогов и отчётов», блок 2; прототип v181 admin/law-admin.js: renderLawActs, lawActDlg, DX.acts,
 * DX.lawlinks; план разработки 01.12.2026, этап 1, П6). Новая редакция акта ссылки сама не переводит:
 * перевод — в окне акта (все ссылки прежней редакции) или в окне записи справочника (одна ссылка).
 */

type Act = AdminLawAct;
type IoSlot = { dict: 'lawacts' | 'lawlinks'; action: 'export' | 'import' };

const GRID_KEY = 'pdicts.lawacts';
const DEFAULT_VISIBLE = ['short', 'edition', 'editionLaw', 'n', 'old', 'url'];

/** Редакция на экране: «06.08.2026», без редакции — «—». */
const edText = (t: Translate, ed: string | null) => lawEditionText(ed) || t('pdicts.law.no_ed');

function actColumns(t: Translate): GridColumn<Act>[] {
  return [
    {
      key: 'key',
      label: t('pdicts.law.col.key'),
      type: 'text',
      width: 90,
      text: (a) => a.key,
      cell: (a) => <span className="font-mono text-[12.5px]">{a.key}</span>,
    },
    {
      key: 'short',
      label: t('pdicts.law.col.act'),
      type: 'text',
      width: 280,
      text: (a) => a.shortName,
      cell: (a) => <span className="font-semibold">{a.shortName}</span>,
    },
    {
      key: 'edition',
      label: t('pdicts.law.col.edition'),
      type: 'text',
      width: 120,
      text: (a) => edText(t, a.edition),
    },
    {
      key: 'editionLaw',
      label: t('pdicts.law.col.edition_law'),
      type: 'text',
      width: 260,
      text: (a) => a.editionLaw,
    },
    {
      key: 'n',
      label: t('pdicts.law.col.n'),
      type: 'int',
      width: 90,
      numeric: true,
      text: (a) => String(a.links),
    },
    {
      key: 'old',
      label: t('pdicts.law.col.old'),
      type: 'int',
      width: 150,
      numeric: true,
      text: (a) => String(a.old),
    },
    {
      key: 'name',
      label: t('pdicts.law.col.name'),
      type: 'text',
      width: 380,
      text: (a) => a.name,
    },
    {
      key: 'url',
      label: t('pdicts.law.col.url'),
      type: 'text',
      width: 120,
      text: (a) => (lawHttps(a.url) ? t('law.open') : ''),
      cell: (a) => {
        const url = lawHttps(a.url);
        return url ? (
          <LawAnchor href={url}>
            <span className="inline-flex items-center gap-1">
              <Icon name="link" size="sm" />
              {t('law.open')}
            </span>
          </LawAnchor>
        ) : (
          <span className="text-faint">{t('law.url_pending')}</span>
        );
      },
    },
  ];
}

const SORT_VALUE: Record<string, (a: Act) => number> = {
  n: (a) => a.links,
  old: (a) => a.old,
};

/** «+ Добавить» вкладки: «Акт», «Выгрузить» и «Загрузить» актов, ссылок на закон. */
function useLawAddRequest(run: (actionId: string) => void) {
  const { addRequest, clearAddRequest } = useShell();
  const request = addRequest?.moduleId === 'pdicts' ? addRequest : null;
  const start = useEffectEvent((actionId: string) => run(actionId));
  useEffect(() => {
    if (!request) return;
    start(request.actionId);
    clearAddRequest();
  }, [request, clearAddRequest]);
}

export function LawActsTab() {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const client = useQueryClient();
  const refresh = useLawRefresh();
  const acts = useQuery(lawActsQuery);
  const columns = useMemo(() => actColumns(t), [t]);
  const local = useMemo<LocalColumn<Act>[]>(
    () => columns.map((c) => ({ key: c.key, text: c.text, sortValue: SORT_VALUE[c.key] })),
    [columns],
  );
  const labels = useGridLabels('pdicts.lawacts_count');
  const view = useViewSettings(GRID_KEY);
  const { search, clearSearch } = useShell();
  // Актов немного: приходят одним ответом, страницу собирает браузер (как «Виды подписок»).
  const fetchPage = useCallback<FetchListPage<Act>>(
    async (params) => {
      const data = await client.fetchQuery({ ...lawActsQuery, staleTime: Infinity });
      return localGridPage(data.items, params, local);
    },
    [client, local],
  );
  const list = useListPage({
    gridKey: GRID_KEY,
    columns,
    audit: false,
    defaultVisible: DEFAULT_VISIBLE,
    settings: view.settings,
    defaultSort: null,
    search,
    enabled: view.ready,
    fetchPage,
  });

  const [dlg, setDlg] = useState<DialogSlot<Act | null> | null>(null);
  const [del, setDel] = useState<DialogSlot<Act> | null>(null);
  const [io, setIo] = useState<DialogSlot<IoSlot> | null>(null);
  const openIo = (dict: IoSlot['dict'], action: IoSlot['action']) =>
    setIo(openSlot<IoSlot>({ dict, action }));

  useLawAddRequest((actionId) => {
    if (actionId === 'act') setDlg(openSlot<Act | null>(null));
    else if (actionId === 'io_export') openIo('lawacts', 'export');
    else if (actionId === 'io_import') openIo('lawacts', 'import');
    else if (actionId === 'law_export') openIo('lawlinks', 'export');
    else if (actionId === 'law_import') openIo('lawlinks', 'import');
  });

  const remove = async (a: Act) => {
    const res = await deleteLawAct(a.key, a.version);
    if (!res.ok) return toast(errorText(res.error), { bad: true, icon: 'alert' });
    refresh();
    toast(t('pdicts.law.act_deleted'), { icon: 'trash' });
  };

  const actions = (a: Act): ActionEntry[] => {
    const url = lawHttps(a.url);
    return [
      {
        id: 'edit',
        label: t('pdicts.law.act_edit'),
        icon: 'edit',
        run: () => setDlg(openSlot<Act | null>(a)),
      },
      {
        id: 'open',
        label: t('pdicts.law.act_open'),
        icon: 'link',
        disabled: !url,
        reason: url ? undefined : t('law.mark.no_url'),
        run: () => openLawUrl(url),
      },
      { id: 'sep', separator: true },
      {
        id: 'delete',
        label: t('pdicts.law.act_delete'),
        icon: 'trash',
        danger: true,
        disabled: a.links > 0,
        reason: a.links > 0 ? t('err.law_act_used', { n: a.links }) : undefined,
        run: () => setDel(openSlot(a)),
      },
    ];
  };

  return (
    <div className="flex flex-col gap-3.5" data-law-acts="">
      <Note icon="info">{t('pdicts.law.tab_note')}</Note>
      <Box title={t('pdicts.law.acts_box')}>
        <IoBar
          text={t('pdicts.law.io_acts')}
          onExport={() => openIo('lawacts', 'export')}
          onImport={() => openIo('lawacts', 'import')}
        />
        <DataGrid
          columns={columns}
          defaultVisible={DEFAULT_VISIBLE}
          defaultSort={null}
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
          empty={<EmptyState icon="book" title={t('grid.empty')} />}
          rowKey={(a) => a.key}
          titleKey="short"
          label={t('pdicts.title.lawacts')}
          labels={labels}
          actions={actions}
          onOpen={(a) => setDlg(openSlot<Act | null>(a))}
        />
      </Box>
      <Box title={t('pdicts.law.links_box')}>
        <div data-law-links-io="">
          <IoBar
            text={t('pdicts.law.io_links')}
            onExport={() => openIo('lawlinks', 'export')}
            onImport={() => openIo('lawlinks', 'import')}
          />
        </div>
      </Box>
      <DictHistory dict="lawacts" />
      {dlg ? (
        <LawActDialog
          key={`law-act-${dlg.n}`}
          open={dlg.open}
          onClose={() => setDlg(closeSlot)}
          act={dlg.data}
          all={acts.data?.items ?? []}
        />
      ) : null}
      {del ? (
        <ConfirmDialog
          key={`law-act-del-${del.n}`}
          open={del.open}
          onClose={() => setDel(closeSlot)}
          title={t('pdicts.law.act_delete_q', { name: del.data.shortName })}
          text={t('pdicts.law.act_delete_text')}
          ok={t('pdicts.law.act_delete')}
          danger
          onConfirm={() => void remove(del.data)}
        />
      ) : null}
      {io?.data.action === 'export' ? (
        <ExportDialog
          key={`io-${io.n}`}
          dict={io.data.dict}
          open={io.open}
          onClose={() => setIo(closeSlot)}
        />
      ) : io ? (
        <ImportDialog
          key={`io-${io.n}`}
          dict={io.data.dict}
          open={io.open}
          onClose={() => setIo(closeSlot)}
        />
      ) : null}
    </div>
  );
}

/** Поля окна акта, как их набрал администратор: редакция — «ДД.ММ.ГГГГ». */
interface ActForm {
  key: string;
  shortName: string;
  name: string;
  edition: string;
  editionLaw: string;
  url: string;
  note: string;
}

const formOf = (a: Act | null): ActForm => ({
  key: a?.key ?? '',
  shortName: a?.shortName ?? '',
  name: a?.name ?? '',
  edition: lawEditionText(a?.edition),
  editionLaw: a?.editionLaw ?? '',
  url: a?.url ?? '',
  note: a?.note ?? '',
});

type ActErrors = Partial<Record<LawActField, LawProblem>>;

const errText = (t: Translate, p: LawProblem | undefined) =>
  p ? t(`pdicts.law.err.${p}` as UiTextKey) : undefined;

/**
 * Окно акта (прототип lawActDlg): ключ (у сохранённого не меняется), короткое и полное название, редакция,
 * чем внесена, адрес редакции, примечание; у сохранённого — «Ссылки по редакциям · N» и «Перевести N
 * ссылок с ред. X на ред. Y» для каждой прежней редакции. Перевод идёт по сохранённому акту: правку
 * сначала сохраняют.
 */
function LawActDialog({
  open,
  onClose,
  act,
  all,
}: {
  open: boolean;
  onClose: () => void;
  act: Act | null;
  all: readonly Act[];
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const failText = useFailText();
  const client = useQueryClient();
  const refresh = useLawRefresh();
  const id = useId();
  const [current, setCurrent] = useState(act);
  const [form, setForm] = useState<ActForm>(() => formOf(act));
  const [errors, setErrors] = useState<ActErrors>({});
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const [reloading, setReloading] = useState(false);
  const isNew = act === null;

  const set = (field: keyof ActForm, value: string) => {
    setForm((f) => ({ ...f, [field]: value }));
    setDirty(true);
  };

  const fresh = async (key: string) => {
    const data = await client.fetchQuery({ ...lawActsQuery, staleTime: 0 });
    return data.items.find((a) => a.key === key) ?? null;
  };

  const reload = async () => {
    if (!current) return;
    setReloading(true);
    const [a, failure] = await settled(fresh(current.key));
    setReloading(false);
    if (!a) return toast(failText(failure), { bad: true });
    setCurrent(a);
    setForm(formOf(a));
    setErrors({});
    setDirty(false);
    setChanged(false);
  };

  const save = async () => {
    const edition = lawEditionDate(form.edition);
    const value: LawActValue = {
      key: form.key.trim(),
      shortName: form.shortName.trim(),
      name: form.name.trim(),
      edition: edition ?? null,
      editionLaw: form.editionLaw.trim(),
      url: form.url.trim() || null,
      note: form.note.trim(),
      editions: {},
    };
    const found: ActErrors = {
      ...lawActProblems(value, { isNew, keys: new Set(all.map((a) => a.key)) }),
      ...(edition === undefined ? { edition: 'edition' as const } : {}),
    };
    setErrors(found);
    if (Object.keys(found).length) return;
    if (!dirty && current) {
      // Без правок — «Сохранено», как lawActDlg прототипа.
      toast(t('pdicts.law.saved'));
      return onClose();
    }
    const body = {
      shortName: value.shortName,
      name: value.name,
      edition: value.edition,
      editionLaw: value.editionLaw,
      url: value.url,
      note: value.note,
    };
    setBusy(true);
    const res = current
      ? await updateLawAct(current.key, { ...body, version: current.version })
      : await createLawAct({ ...body, key: value.key });
    setBusy(false);
    if (res.ok) {
      const saved = AdminLawActSaved.safeParse(res.data);
      refresh();
      onClose();
      return toast(
        t(saved.success && saved.data.editionChanged ? 'pdicts.law.saved_old' : 'pdicts.law.saved'),
        { icon: 'check' },
      );
    }
    if (res.error.code === 'record_changed') return setChanged(true);
    const d = res.error.details as { field?: unknown; problem?: unknown } | undefined;
    if (res.error.code === 'law_invalid' && typeof d?.field === 'string') {
      return setErrors({ [d.field as LawActField]: d.problem as LawProblem });
    }
    toast(errorText(res.error), { bad: true, icon: 'alert' });
  };

  const move = async (from: string | null) => {
    if (!current) return;
    setBusy(true);
    const res = await moveLawAct(current.key, current.version, from);
    setBusy(false);
    if (!res.ok) {
      if (res.error.code === 'record_changed') return setChanged(true);
      return toast(errorText(res.error), { bad: true, icon: 'alert' });
    }
    const moved = AdminLawActMoved.safeParse(res.data);
    if (moved.success) setCurrent(moved.data.act);
    refresh();
    toast(t('pdicts.law.moved', { n: moved.success ? moved.data.n : 0 }), { icon: 'check' });
  };

  const input = (
    field: keyof ActForm & LawActField,
    label: string,
    opts: {
      required?: boolean;
      full?: boolean;
      hint?: string;
      placeholder?: string;
      mono?: boolean;
      readOnly?: boolean;
      max?: number;
    } = {},
  ) => (
    <Field
      id={`${id}-${field}`}
      label={label}
      required={opts.required}
      full={opts.full}
      hint={opts.hint}
      error={errText(t, errors[field])}
    >
      {(c) => (
        <input
          {...c}
          value={form[field]}
          onChange={(e) => set(field, e.target.value)}
          placeholder={opts.placeholder}
          readOnly={opts.readOnly}
          maxLength={opts.max}
          className={inputClass({ mono: opts.mono })}
          data-law-act-field={field}
        />
      )}
    </Field>
  );

  // Ссылки по редакциям: прежние — с кнопкой перевода, если у акта есть редакция и адрес https.
  const by = current?.byEdition ?? [];
  const old = current && lawCanMove(current) ? by.filter((b) => b.edition !== current.edition) : [];

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="mid"
      title={current ? current.shortName : t('pdicts.law.act_new')}
      sub={t('pdicts.law.act_sub')}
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
            data-law-act-save=""
          >
            {t('btn.save')}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5" data-law-act-dialog="">
        {changed ? (
          <RecordChangedNotice
            message={t('err.record_changed')}
            reloadLabel={t('form.reload')}
            onReload={() => void reload()}
            reloading={reloading}
          />
        ) : null}
        <FormGrid>
          {input('key', t('pdicts.law.col.key'), {
            required: true,
            hint: t(isNew ? 'pdicts.law.hint.key_new' : 'pdicts.law.hint.key'),
            placeholder: t('pdicts.law.ph.key'),
            mono: true,
            readOnly: !isNew,
            max: 40,
          })}
          {input('shortName', t('pdicts.law.col.short'), {
            required: true,
            placeholder: t('pdicts.law.ph.short'),
            max: LAW_LIMITS.shortName,
          })}
          {input('name', t('pdicts.law.col.name'), {
            required: true,
            full: true,
            max: LAW_LIMITS.name,
          })}
          {input('edition', t('pdicts.law.col.edition'), {
            hint: t('pdicts.law.hint.act_edition'),
            placeholder: t('pdicts.law.ph.edition'),
          })}
          {input('editionLaw', t('pdicts.law.col.edition_law'), {
            placeholder: t('pdicts.law.ph.edition_law'),
            max: LAW_LIMITS.editionLaw,
          })}
          {input('url', t('pdicts.law.col.act_url'), {
            full: true,
            hint: t('pdicts.law.hint.act_url'),
            placeholder: t('pdicts.law.ph.url'),
            mono: true,
            max: LAW_LIMITS.url,
          })}
          <Field
            id={`${id}-note`}
            label={t('pdicts.law.col.note')}
            full
            error={errText(t, errors.note)}
          >
            {(c) => (
              <textarea
                {...c}
                value={form.note}
                onChange={(e) => set('note', e.target.value)}
                maxLength={LAW_LIMITS.note}
                className={`${inputClass({ multiline: true })} min-h-[52px]`}
                data-law-act-field="note"
              />
            )}
          </Field>
        </FormGrid>
        {current ? (
          <Box title={t('pdicts.law.by_ed', { n: current.links })}>
            <div className="flex flex-col gap-2" data-law-by-ed="">
              {by.length ? (
                <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[13px]">
                  {by.map((b) => (
                    <li key={b.edition ?? ''}>
                      {t(`pdicts.law.by_ed_row.${pluralForm(b.n)}`, {
                        ed: edText(t, b.edition),
                        n: b.n,
                      })}
                      {b.edition === current.edition ? (
                        <>
                          {' '}
                          <Pill tone="ok" size="sm">
                            {t('pdicts.law.current')}
                          </Pill>
                        </>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="m-0 text-[13px] text-faint">{t('pdicts.law.no_links')}</p>
              )}
              {old.length ? (
                <>
                  <div className="flex flex-wrap gap-2">
                    {old.map((b) => (
                      <button
                        key={b.edition ?? ''}
                        type="button"
                        className={buttonClass('default', 'sm')}
                        disabled={busy || changed}
                        onClick={() => void move(b.edition)}
                        data-law-act-move={lawEditionText(b.edition) || '-'}
                      >
                        <Icon name="right" size="sm" />
                        {t(`pdicts.law.move.${pluralForm(b.n)}`, {
                          n: b.n,
                          from: edText(t, b.edition),
                          to: edText(t, current.edition),
                        })}
                      </button>
                    ))}
                  </div>
                  <div className="text-[12px] text-muted">{t('pdicts.law.move_hint')}</div>
                </>
              ) : null}
            </div>
          </Box>
        ) : null}
      </div>
    </Modal>
  );
}
