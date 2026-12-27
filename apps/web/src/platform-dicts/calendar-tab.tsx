'use client';

import { formatDateRu, pluralForm } from '@buhuchet/domain';
import { AdminCalendarCopied, AdminCalendarCopyPlan } from '@buhuchet/shared';
import { buttonClass, EmptyState, Modal, Note, Timeline, useToast } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useState } from 'react';
import { api, apiFailure, callApi } from '../api-client';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { useErrorText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { ProdCalendar } from '../prod-cal/prod-cal';
import { prodCalStateQuery, useProdCalRefresh } from '../prod-cal/prod-cal-data';
import { DayEditDialog } from '../prod-cal/prod-cal-edit';
import { YearFileDialog } from '../prod-cal/prod-cal-file';
import { useProdCal, type DayEdit } from '../prod-cal/prod-cal-store';
import { useShell } from '../shell/context';
import { DictHistory } from './dict-history-box';
import { duesNote, duesShown, useDuesPreview } from './dues-preview';
import { ExportDialog, ImportDialog, IoBar } from './io-dialogs';

const calendar = api.api.admin['platform-dicts'].calendar;

const copyPlanQuery = {
  queryKey: ['admin', 'pdicts', 'calendar', 'copy'],
  queryFn: async () => {
    const res = await calendar.copy.$get();
    if (!res.ok) throw await apiFailure(res);
    return AdminCalendarCopyPlan.parse(await res.json());
  },
};

/** Название дня: у рабочей субботы без названия — «Рабочая суббота» (прототип holidayRows). */
const dayName = (x: { name: string }, t: Translate) =>
  x.name || t('dicts.platform.calendar.workday');

/**
 * «Создать календарь следующего года копированием» (прототип calCopyDlg): что будет скопировано —
 * «дата → дата», название и тип; копировать нечего — так и сказано.
 */
function CalendarCopyDialog({
  open,
  onClose,
  year,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  year: number;
  onDone: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const plan = useQuery(copyPlanQuery);
  // Сколько сроков изменит копирование — отдельным запросом: та же запись, которая откатывается.
  const dues = useDuesPreview('calendar:copy', plan.data?.items.length ? true : null, (_, signal) =>
    calendar.copy['dues-preview'].$post(undefined, { init: { signal } }),
  );
  const [busy, setBusy] = useState(false);
  const next = plan.data?.year ?? year + 1;
  const items = plan.data?.items;
  const n = items?.length ?? 0;
  const prev = { y: next, prev: next - 1 };

  const copy = async () => {
    setBusy(true);
    const res = await callApi(() => calendar.copy.$post());
    setBusy(false);
    if (!res.ok) return toast(errorText(res.error), { bad: true });
    const done = AdminCalendarCopied.parse(res.data);
    onDone();
    onClose();
    const recalc = done.recalculated
      ? t(`pdicts.cal.toast.recalc.${pluralForm(done.recalculated)}`, { n: done.recalculated })
      : '';
    const pending = done.pending ? `. ${t('pdicts.dues.pending')}` : '';
    toast(`${t('pdicts.cal.toast.copied', { n: done.copied, y: done.year })}${recalc}${pending}`, {
      icon: 'calendar',
    });
  };

  let body;
  if (plan.isError) {
    body = (
      <EmptyState
        icon="alert"
        title={t('grid.load_error')}
        text={t('grid.load_error_text')}
        actions={[
          {
            id: 'retry',
            label: t('grid.retry'),
            icon: 'refresh',
            onClick: () => void plan.refetch(),
          },
        ]}
      />
    );
  } else if (!items) {
    body = <div className="h-24" aria-busy="true" />;
  } else if (n === 0) {
    body = <Note icon="info">{t('pdicts.cal.copy.none', prev)}</Note>;
  } else {
    body = (
      <div className="flex flex-col gap-3">
        <Note tone="warn" icon="alert">
          {t('pdicts.cal.copy.warn', prev)}
        </Note>
        {duesShown(dues) ? <Note tone="warn">{duesNote(t, dues, 'pdicts.cal.dues')}</Note> : null}
        <Timeline
          label={t('pdicts.cal.copy.title', prev)}
          items={items.map((x) => ({
            id: x.to,
            date: `${formatDateRu(x.from)} →`,
            time: formatDateRu(x.to),
            text: dayName(x, t),
            who: t(`dicts.platform.calendar.${x.kind}`),
          }))}
        />
      </div>
    );
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      title={t('pdicts.cal.copy.title', prev)}
      sub={t('pdicts.cal.copy.sub', prev)}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t(n ? 'btn.cancel' : 'btn.close')}
          </button>
          {n ? (
            <button
              type="button"
              className={buttonClass('cta')}
              disabled={busy}
              onClick={() => void copy()}
            >
              {t(`pdicts.cal.copy.ok.${pluralForm(n)}`, { n })}
            </button>
          ) : null}
        </>
      }
    >
      {body}
    </Modal>
  );
}

/** «+ Добавить» вкладки: «Файл года (PDF)», «Особый день», копирование года, Excel. */
function useCalendarAddRequest(run: (actionId: string) => void) {
  const { addRequest, clearAddRequest } = useShell();
  const request = addRequest?.moduleId === 'pdicts' ? addRequest : null;
  const start = useEffectEvent((actionId: string) => run(actionId));
  useEffect(() => {
    if (!request) return;
    start(request.actionId);
    clearAddRequest();
  }, [request, clearAddRequest]);
}

/**
 * Админка → «Справочники платформы» → «Производственный календарь» (доработки 23.12.2026, П2; прототип
 * v215 renderPDicts → renderProdCal): то же окно, что у организации, с правкой дня и загрузкой файла
 * года; «Выгрузить» и «Загрузить» — над «Списком», ниже — «История изменений».
 */
export function CalendarTab() {
  const t = useT();
  const refresh = useProdCalRefresh();
  const state = useQuery(prodCalStateQuery).data;
  const { day } = useProdCal();
  // День без даты — «Особый день» из «+ Добавить»: дата — выбранный день или сегодня.
  const [editing, setEditing] = useState<DialogSlot<Partial<DayEdit>> | null>(null);
  const [loading, setLoading] = useState<DialogSlot<null> | null>(null);
  const [copying, setCopying] = useState<DialogSlot<null> | null>(null);
  const [io, setIo] = useState<DialogSlot<'export' | 'import'> | null>(null);
  const openIo = (what: 'export' | 'import') => setIo(openSlot(what));
  const edit = (data: Partial<DayEdit>) => setEditing(openSlot(data));
  useCalendarAddRequest((actionId) => {
    if (actionId === 'calendar_file') setLoading(openSlot(null));
    // Календарь мог ещё не загрузиться: окно откроется, как только он придёт. День прошлого года
    // править нельзя — тогда, как в прототипе (pdAdd), сегодня.
    if (actionId === 'calendar_day') {
      const picked = state && day && day.slice(0, 4) >= state.today.slice(0, 4);
      edit(picked ? { date: day } : {});
    }
    if (actionId === 'calendar_copy') setCopying(openSlot(null));
    if (actionId === 'io_export') openIo('export');
    if (actionId === 'io_import') openIo('import');
  });

  return (
    <div className="flex flex-col gap-3.5">
      <ProdCalendar
        admin={{
          onEdit: (date) => edit({ date }),
          onLoad: () => setLoading(openSlot(null)),
          listBar: <IoBar onExport={() => openIo('export')} onImport={() => openIo('import')} />,
          rowActions: (x) => [
            {
              id: 'edit',
              label: t('prodcal.list.edit'),
              icon: 'edit',
              run: () => edit({ date: x.date }),
            },
            {
              id: 'reset',
              label: t('prodcal.list.reset'),
              icon: 'refresh',
              run: () => edit({ date: x.date, kind: 'std' }),
            },
          ],
        }}
      />
      <DictHistory dict="calendar" />
      {io?.data === 'export' ? (
        <ExportDialog
          key={`io-${io.n}`}
          dict="calendar"
          open={io.open}
          onClose={() => setIo(closeSlot)}
        />
      ) : io ? (
        <ImportDialog
          key={`io-${io.n}`}
          dict="calendar"
          open={io.open}
          onClose={() => {
            setIo(closeSlot);
            refresh();
          }}
        />
      ) : null}
      {state && editing ? (
        <DayEditDialog
          key={`edit-${editing.n}`}
          state={state}
          date={editing.data.date ?? state.today}
          kind={editing.data.kind}
          open={editing.open}
          onClose={() => setEditing(closeSlot)}
        />
      ) : null}
      {state && loading ? (
        <YearFileDialog
          key={`file-${loading.n}`}
          state={state}
          open={loading.open}
          onClose={() => setLoading(closeSlot)}
        />
      ) : null}
      {state && copying ? (
        <CalendarCopyDialog
          key={`copy-${copying.n}`}
          open={copying.open}
          onClose={() => setCopying(closeSlot)}
          year={Number(state.today.slice(0, 4))}
          onDone={refresh}
        />
      ) : null}
    </div>
  );
}
