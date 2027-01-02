'use client';

import {
  bishkekDate,
  formatDateRu,
  PAST_REPORTS_STEP,
  pluralForm,
  type UiTextKey,
} from '@buhuchet/domain';
import {
  PAST_REPORTS_REASON_MAX,
  type PastReports,
  ReportBulkResult,
  type PastReportRow,
} from '@buhuchet/shared';
import {
  buttonClass,
  CHECKBOX_CLASS,
  ChipSelect,
  Field,
  FormGrid,
  Icon,
  inputClass,
  Modal,
  Note,
  Pill,
  useToast,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { api, callApi } from '../api-client';
import { InfoTip } from '../kpi/kpi-table';
import { useErrorText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { pastReportsQuery } from './reports-data';
import { pastMonths, pastShown, startMonths } from './past-model';
import {
  closePastReports,
  openPastReports,
  usePastReportsRequest,
  type PastReportsRequest,
} from './past-store';
import { useReportsRefresh } from './reports-data';

/** Сколько строк показать сразу (прототип: 60 и «Показать все»). */
const FIRST_ROWS = 60;

const reportsText = (t: Translate, n: number) =>
  t(`report.count.${pluralForm(n)}` as UiTextKey, { n });

const monthTitle = (t: Translate, month: string) =>
  t('report.period.m_full', {
    month: t(`report.month.${Number(month.slice(5))}` as UiTextKey),
    y: month.slice(0, 4),
  });

/** Окно оболочки: одно на платформу, каждое открытие — заново. */
export function PastReportsHost() {
  const request = usePastReportsRequest();
  return request ? <PastReportsWindow key={request.n} request={request} /> : null;
}

function PastReportsWindow({ request }: { request: PastReportsRequest }) {
  const t = useT();
  const query = useQuery({
    queryKey: ['reports', 'past', request.n],
    queryFn: pastReportsQuery.queryFn,
    enabled: request.open,
    staleTime: Infinity,
    gcTime: 0,
  });
  return query.data ? (
    <PastForm request={request} data={query.data} />
  ) : (
    <Modal
      open={request.open}
      onClose={closePastReports}
      kind="form"
      size="mid"
      title={t('report.past.title')}
      sub={t('report.past.sub')}
    >
      {query.isError ? (
        <Note tone="bad">{t('report.past.load_error')}</Note>
      ) : (
        <div className="min-h-24" aria-busy="true" />
      )}
    </Modal>
  );
}

/**
 * «Закрыть прошлые отчёты» (версия 229, Р1–Р5; прототип modules/report-past.js, `rpDlg`): месяцы, контрагент,
 * отчёты с галочками и причина; «Отменить закрытие» — вторым вариантом вверху. Что закрыть у каждого отчёта,
 * сервер решает заново.
 */
function PastForm({ request, data }: { request: PastReportsRequest; data: PastReports }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useReportsRefresh();
  const id = useId();
  const [undo, setUndo] = useState(!!request.undo);
  const [months, setMonths] = useState<ReadonlySet<string>>(() => startMonths(data.close, request));
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState('');
  const [all, setAll] = useState(false);
  const [why, setWhy] = useState('');
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  // «Отменить» в сообщении и карточке — только названные отчёты: чисел всей организации в окне нет.
  const ids = request.ids;
  const list = undo ? data.undo : data.close;
  const source = ids ? list.filter((r) => ids.includes(r.id)) : list;
  const shut = ids ? 0 : undo ? data.undoShut : data.closeShut;
  const rest = ids ? 0 : undo ? data.undoRest : data.closeRest;
  const rows = pastShown(source, { ids, months, query });
  const picked = rows.filter((r) => !off.has(r.id));
  const shown = all ? rows : rows.slice(0, FIRST_ROWS);
  const money = undo ? 0 : picked.filter((r) => r.pay && r.received).length;
  const turn = (to: boolean) => {
    setUndo(to);
    setMonths(new Set());
    setOff(new Set());
    setQuery('');
    setAll(false);
  };
  const toggle = (set: ReadonlySet<string>, key: string) => {
    const next = new Set(set);
    if (!next.delete(key)) next.add(key);
    return next;
  };

  const submit = async () => {
    if (!picked.length || busy) return;
    if (!why.trim()) {
      setFailed(true);
      return void document.getElementById(`${id}-why`)?.focus();
    }
    setBusy(true);
    const items = picked.map((r) => ({ id: r.id, version: r.version }));
    const path = api.api.reports.past;
    let done = 0;
    let skipped = 0;
    for (let i = 0; i < items.length; i += PAST_REPORTS_STEP) {
      const json = { reason: why.trim(), items: items.slice(i, i + PAST_REPORTS_STEP) };
      const result = await callApi(() =>
        undo ? path.undo.$post({ json }) : path.close.$post({ json }),
      );
      if (!result.ok) {
        setBusy(false);
        // Прежние части уже записаны: список окна обновляется, остальное можно повторить.
        if (i) refresh();
        return void toast(errorText(result.error), { bad: true });
      }
      const part = ReportBulkResult.parse(result.data);
      done += part.done;
      skipped += part.skipped;
    }
    setBusy(false);
    const pickedIds = picked.map((r) => r.id);
    closePastReports();
    refresh();
    const text = t(undo ? 'report.past.undone' : 'report.past.closed', {
      reports: reportsText(t, done),
    });
    toast(skipped ? t('report.past.skipped', { text, n: skipped }) : text, {
      icon: undo ? 'history' : 'check',
      ...(!undo && done
        ? {
            action: {
              label: t('report.past.undo_back'),
              run: () => openPastReports({ undo: true, ids: pickedIds }),
            },
          }
        : {}),
    });
  };

  return (
    <Modal
      open={request.open}
      onClose={closePastReports}
      kind="form"
      size="mid"
      dirty={why !== ''}
      title={t('report.past.title')}
      sub={t('report.past.sub')}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={closePastReports}>
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            data-past-ok=""
            className={buttonClass('cta')}
            disabled={!picked.length || busy}
            onClick={() => void submit()}
          >
            <Icon name={undo ? 'history' : 'check'} size="sm" />
            {!picked.length
              ? t(undo ? 'report.past.undo' : 'report.past.close')
              : undo
                ? t('report.past.undo_n', { n: picked.length })
                : t('report.past.close_n', { reports: reportsText(t, picked.length) })}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-past-reports="">
        {request.ids ? null : (
          <>
            <ChipSelect
              label={t('report.past.mode')}
              value={undo ? 'undo' : 'close'}
              onChange={(v) => turn(v === 'undo')}
              options={[
                { value: 'close', label: t('report.past.close') },
                { value: 'undo', label: t('report.past.undo') },
              ]}
            />
            {source.length ? (
              <FormGrid>
                <Field
                  id={`${id}-months`}
                  label={
                    <>
                      {t('report.past.months')}{' '}
                      <InfoTip label={t('report.past.months')} text={t('report.past.months_tip')} />
                    </>
                  }
                  full
                >
                  {() => (
                    <div
                      role="group"
                      aria-label={t('report.past.months')}
                      className="flex flex-wrap gap-1.5"
                    >
                      {pastMonths(source).map(({ month, n }) => {
                        const on = months.has(month);
                        return (
                          <button
                            key={month}
                            type="button"
                            data-past-month={month}
                            aria-pressed={on}
                            onClick={() => setMonths(toggle(months, month))}
                            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-[11px] py-1 text-[12.5px] font-[550] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${on ? 'border-transparent bg-accent text-on-accent shadow-cta' : 'border-line bg-raised text-muted'}`}
                          >
                            {monthTitle(t, month)}
                            <span className="tabular-nums opacity-70">{n}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </Field>
                <Field id={`${id}-cp`} label={t('report.past.cp')} full>
                  {(control) => (
                    <input
                      {...control}
                      data-past-query=""
                      className={inputClass()}
                      placeholder={t('report.past.cp_hint')}
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  )}
                </Field>
              </FormGrid>
            ) : null}
          </>
        )}
        {!source.length ? (
          shut ? null : (
            <Note icon="ok">{t(undo ? 'report.past.none_undo' : 'report.past.none')}</Note>
          )
        ) : !request.ids && !months.size ? (
          <span className="text-[12px] text-muted">
            {t(undo ? 'report.past.pick_undo' : 'report.past.pick')}
          </span>
        ) : !rows.length ? (
          <span className="text-[12px] text-muted">{t('report.past.not_found')}</span>
        ) : (
          <>
            <label className="flex cursor-pointer items-center gap-3 px-3 text-[13px] font-semibold">
              <input
                type="checkbox"
                data-past-all=""
                className={CHECKBOX_CLASS}
                checked={picked.length === rows.length}
                ref={(el) => {
                  if (el) el.indeterminate = picked.length > 0 && picked.length < rows.length;
                }}
                onChange={(e) => {
                  const next = new Set(off);
                  for (const r of rows) {
                    if (e.target.checked) next.delete(r.id);
                    else next.add(r.id);
                  }
                  setOff(next);
                }}
              />
              {t('report.past.all')}
            </label>
            <ul className="m-0 flex list-none flex-col rounded-xl border border-line p-0">
              {shown.map((r) => (
                <PastRow
                  key={r.id}
                  t={t}
                  r={r}
                  undo={undo}
                  on={!off.has(r.id)}
                  onToggle={() => setOff(toggle(off, r.id))}
                />
              ))}
            </ul>
            {rows.length > shown.length ? (
              <button
                type="button"
                className={`${buttonClass('default', 'sm')} self-start`}
                onClick={() => setAll(true)}
              >
                {t('report.past.more', { n: rows.length })}
              </button>
            ) : null}
          </>
        )}
        {money ? (
          <Note icon="wallet">
            {t(`report.past.money.${pluralForm(money)}` as UiTextKey, { n: money })}
          </Note>
        ) : null}
        {shut ? (
          <Note icon="lock">{t('report.past.shut', { reports: reportsText(t, shut) })}</Note>
        ) : null}
        {rest ? <Note>{t('report.past.rest', { reports: reportsText(t, rest) })}</Note> : null}
        <FormGrid>
          <Field
            id={`${id}-why`}
            label={t('report.past.why')}
            required
            full
            error={failed && !why.trim() ? t('report.past.why_need') : undefined}
          >
            {(control) => (
              <input
                {...control}
                data-past-why=""
                maxLength={PAST_REPORTS_REASON_MAX}
                className={inputClass()}
                placeholder={t('report.past.why_hint')}
                value={why}
                onChange={(e) => setWhy(e.target.value)}
              />
            )}
          </Field>
        </FormGrid>
      </div>
    </Modal>
  );
}

function PastRow({
  t,
  r,
  undo,
  on,
  onToggle,
}: {
  t: Translate;
  r: PastReportRow;
  undo: boolean;
  on: boolean;
  onToggle: () => void;
}) {
  return (
    <li className="border-b border-line last:border-b-0">
      <label
        data-past-row={r.id}
        className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-row-hover"
      >
        <input type="checkbox" className={CHECKBOX_CLASS} checked={on} onChange={onToggle} />
        <span className="min-w-0 grow">
          <span className="block text-[13px] font-semibold">{r.contractor.name}</span>
          <span className="block text-[12px] text-muted">
            {t('report.past.due', {
              type: r.type,
              period: r.period,
              date: formatDateRu(r.shownDue),
            })}
          </span>
        </span>
        {undo ? (
          <span className="shrink-0 text-[12px] text-faint">
            {r.closedAt ? formatDateRu(bishkekDate(new Date(r.closedAt))) : null}
          </span>
        ) : (
          <Pill tone="ok" size="sm">
            {t(
              r.submit && r.pay
                ? 'report.past.to.both'
                : r.submit
                  ? 'report.past.to.sub'
                  : 'report.past.to.pay',
            )}
          </Pill>
        )}
      </label>
    </li>
  );
}
