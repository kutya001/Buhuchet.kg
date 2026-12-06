'use client';

import { AssignmentBulkResult, type AssignmentMassOptions } from '@buhuchet/shared';
import {
  buttonClass,
  CHECKBOX_CLASS,
  CheckRow,
  ConfirmDialog,
  Field,
  Hint,
  inputClass,
  linkButtonClass,
  Modal,
  Note,
  Pill,
  useToast,
} from '@buhuchet/ui';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import { api, callApi } from '../api-client';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { InfoTip } from '../kpi/kpi-table';
import { settled } from '../l10n/fail-text';
import { useErrorText, useFailText, useT } from '../l10n/provider';
import { useShell } from '../shell/context';
import { compatText } from './compat-help';
import {
  massAskText,
  massCount,
  massDoneText,
  massPicked,
  massRowNote,
  massSelectable,
  massSummary,
} from './mass-assign-model';
import { massAssignQuery, useReportsRefresh } from './reports-data';

const ROW =
  'flex cursor-pointer items-center gap-2 rounded-[5px] px-[7px] py-[5px] text-[13px] hover:bg-row-hover';
const BOX = 'm-0 h-4 w-4 flex-none cursor-pointer accent-accent';
/** Строка выбора «С какого периода» — как в окне «Кто что сдаёт» (`matrix-assign.tsx`). */
const RADIO =
  'flex items-center gap-2.5 border-b border-line py-2 text-[12px] font-semibold tracking-[.01em] text-muted last:border-b-0';

/**
 * «+ Добавить» → «Назначить отчёты массово» (ТЗ «Назначение отчётов контрагентам» → «Массово: «НДС
 * сдают вот эти компании»»; прототип modules/contractors.js, `massAssignDlg`): данные окна — до
 * открытия, поля сразу на месте.
 */
export function useMassAssign(): { open: () => void; dialog: ReactNode } {
  const failText = useFailText();
  const toast = useToast();
  const client = useQueryClient();
  const [slot, setSlot] = useState<DialogSlot<AssignmentMassOptions> | null>(null);
  const [loading, setLoading] = useState(false);

  const open = async () => {
    if (loading) return;
    setLoading(true);
    const [data, failure] = await settled(
      client.fetchQuery({ ...massAssignQuery(null), staleTime: 0 }),
    );
    setLoading(false);
    if (!data) return void toast(failText(failure), { bad: true });
    setSlot(openSlot(data));
  };

  const dialog = slot ? (
    <MassAssignDialog
      key={`mass-${slot.n}`}
      initial={slot.data}
      open={slot.open}
      onClose={() => setSlot(closeSlot)}
    />
  ) : null;
  return { open: () => void open(), dialog };
}

/**
 * Окно «Назначить отчёт нескольким контрагентам»: вид (по умолчанию НДС), «Ставка для отмеченных» у
 * вида с несколькими ставками, у единого налога — пояснение о ставке по ГКЭД; «С какого периода» —
 * с текущего или с прошлого периода (доработки 03.12.2026, часть Б, П1; прототип v189 `massAssignDlg`):
 * с прошлого — тем, кого обслуживают позже, с начала обслуживания, а у тех, кто вид уже сдаёт, период
 * сдвигается назад («изменится период»); «Сразу отметить прошлые периоды сданными». Срок вида, «Отметить
 * все подходящие» и контрагенты в области: уже сдающие и неподходящие не отмечаются, подходящие по ГКЭД —
 * с меткой. Что будет создано — строкой под списком; «Назначить» — одним сохранением, при изменении
 * периода — после вопроса.
 */
function MassAssignDialog({
  initial,
  open,
  onClose,
}: {
  initial: AssignmentMassOptions;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const failText = useFailText();
  const refresh = useReportsRefresh();
  const { access } = useShell();
  const id = useId();
  const [code, setCode] = useState<string | null>(initial.type?.code ?? null);
  const [old, setOld] = useState(false);
  const [from, setFrom] = useState<string | null>(null);
  const [mark, setMark] = useState(false);
  const [sel, setSel] = useState<ReadonlySet<string>>(() => new Set());
  const [rate, setRate] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(false);
  const initialData = code === (initial.type?.code ?? null) ? { initialData: initial } : {};
  // Прошлые периоды — общий список вида, от выбранного периода не зависит: берётся из ответа «с текущего»
  // (пока он грузится — из прежнего ответа этого же вида); выбранного нет в списке — ближайший прошлый,
  // как `fix` прототипа. «С текущего» — тот же запрос, второго нет.
  const base = useQuery({
    ...massAssignQuery(code),
    ...initialData,
    placeholderData: keepPreviousData,
  });
  const baseType = (base.data ?? initial).type;
  const past = baseType?.code === code ? (baseType.periods?.past ?? []) : [];
  const chosen =
    from && past.some((p) => p.periodStart === from) ? from : (past[0]?.periodStart ?? null);
  const fromMonth = old ? chosen : null;
  const query = useQuery({
    ...massAssignQuery(code, fromMonth),
    ...(fromMonth ? {} : initialData),
    placeholderData: keepPreviousData,
  });
  const data = query.data ?? initial;
  const type = data.type;
  // Пока список нового вида или периода не пришёл, прежний виден, но отмечать в нём нельзя.
  const stale =
    query.isPlaceholderData || (type?.code ?? null) !== code || data.fromMonth !== fromMonth;
  // Строка, которая перестала быть «новой» или «изменится период», снимается с отметки и не вернётся
  // сама при обратном переключении периода (прототип v189: `st.sel.delete` при каждой перерисовке).
  // Сверка — во время отрисовки, один раз на свежий ответ.
  const [checked, setChecked] = useState(data);
  if (!stale && checked !== data) {
    setChecked(data);
    const keep = new Set(
      data.contractors.filter((c) => sel.has(c.id) && massSelectable(c)).map((c) => c.id),
    );
    if (keep.size !== sel.size) setSel(keep);
  }

  if (!type) {
    return (
      <Modal
        open={open}
        onClose={onClose}
        kind="form"
        title={t('report.mass.title')}
        footer={
          <>
            <div className="flex-1" />
            <button type="button" className={buttonClass('default')} onClick={onClose}>
              {t('report.mass.close')}
            </button>
          </>
        }
      >
        <Note>{t('report.mass.no_types')}</Note>
      </Modal>
    );
  }

  const picked = massPicked(data.contractors, sel);
  const chosenRate = type.rates.length > 1 ? (rate ?? type.defaultRate) : null;
  const summary = massSummary(t, type, picked);
  const toggle = (cpId: string, on: boolean) =>
    setSel((s) => {
      const next = new Set(s);
      if (on) next.add(cpId);
      else next.delete(cpId);
      return next;
    });

  const save = async () => {
    setAsk(false);
    const ids = data.contractors.filter((c) => sel.has(c.id) && massSelectable(c)).map((c) => c.id);
    if (!ids.length || busy || stale) return;
    setBusy(true);
    const res = await callApi(() =>
      api.api.assignments.bulk.$post({
        json: {
          reportTypeCode: type.code,
          contractorIds: ids,
          rate: type.singleTax ? null : (chosenRate ?? type.defaultRate),
          fromMonth,
          markPast: !!fromMonth && mark,
          mass: true,
        },
      }),
    );
    setBusy(false);
    refresh();
    if (!res.ok) return void toast(errorText(res.error), { bad: true });
    onClose();
    toast(massDoneText(t, type.shortName, AssignmentBulkResult.parse(res.data)), {
      icon: 'matrix',
    });
  };

  const queryError = query.isError ? (
    <Note tone="bad" alert>
      {failText(query.error)}
    </Note>
  ) : null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="mid"
      dirty={picked.add + picked.change > 0}
      title={t('report.mass.title')}
      sub={t('report.mass.sub')}
      footer={
        <>
          <span className="text-muted" data-mass-selected="">
            {massCount(t, picked)}
          </span>
          <div className="flex-1" />
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            data-mass-ok=""
            className={buttonClass('cta')}
            disabled={!(picked.add + picked.change) || busy || stale}
            onClick={() => (picked.change ? setAsk(true) : void save())}
          >
            {t('report.mass.ok')}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field id={`${id}-type`} label={t('report.mass.type')}>
          {(control) => (
            <select
              {...control}
              data-mass-type=""
              className={`${inputClass()} cursor-pointer`}
              value={code ?? ''}
              onChange={(e) => {
                setCode(e.target.value);
                setSel(new Set());
                setRate(null);
                setFrom(null);
              }}
            >
              {data.types.map((x) => (
                <option key={x.code} value={x.code}>
                  {t('report.mass.type_option', { name: x.name, organ: x.organ })}
                </option>
              ))}
            </select>
          )}
        </Field>
        {type.singleTax ? (
          <Note>{t('report.mass.single_tax')}</Note>
        ) : type.rates.length > 1 ? (
          <Field
            id={`${id}-rate`}
            label={
              <>
                {t('report.mass.rate')}{' '}
                <InfoTip label={t('report.mass.rate_tip')} text={t('report.mass.rate_hint')} />
              </>
            }
          >
            {(control) => (
              <select
                {...control}
                data-mass-rate=""
                className={`${inputClass()} cursor-pointer`}
                value={chosenRate ?? ''}
                onChange={(e) => setRate(e.target.value)}
              >
                {type.rates.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            )}
          </Field>
        ) : null}
        {type.periods ? (
          <div
            role="radiogroup"
            aria-labelledby={`${id}-from`}
            className="flex min-w-0 flex-col gap-[5px]"
            data-mass-period=""
          >
            <span
              id={`${id}-from`}
              className="text-[12px] font-semibold tracking-[.01em] text-muted"
            >
              {t('report.mass.from')}
            </span>
            <label className={`${RADIO} cursor-pointer`}>
              <input
                type="radio"
                name={`${id}-k`}
                data-mass-k="cur"
                className={CHECKBOX_CLASS}
                checked={!old}
                onChange={() => setOld(false)}
              />
              {t('report.mx.cur', { period: type.periods.current.label })}
            </label>
            <label className={`${RADIO} ${past.length ? 'cursor-pointer' : ''}`}>
              <input
                type="radio"
                name={`${id}-k`}
                data-mass-k="old"
                className={CHECKBOX_CLASS}
                checked={old}
                disabled={!past.length}
                onChange={() => setOld(true)}
              />
              <span className="flex min-w-0 flex-col">
                {t('report.mx.old')}
                <Hint>{t('report.mass.old_hint')}</Hint>
              </span>
            </label>
            {past.length ? (
              <div className="pt-0.5 pb-1 pl-[30px]">
                <select
                  aria-label={t('report.mx.past')}
                  data-mass-from=""
                  className={`${inputClass({ full: false })} w-full max-w-[260px] cursor-pointer`}
                  disabled={!old}
                  value={chosen ?? ''}
                  onChange={(e) => setFrom(e.target.value)}
                >
                  {past.map((p) => (
                    <option key={p.periodStart} value={p.periodStart}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
            {old ? (
              <CheckRow
                checked={mark}
                onChange={setMark}
                data-mass-mark=""
                plain
                label={t(access.reportConfirm ? 'cp.asg.mark_confirm' : 'cp.asg.mark')}
              >
                <Hint>{t('report.mx.mark_hint')}</Hint>
              </CheckRow>
            ) : null}
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted">
            {type.rates.length === 1
              ? t('report.mass.due_rate', { rule: type.dueText, rate: type.rates[0]! })
              : t('report.mass.due', { rule: type.dueText })}
          </span>
          <div className="flex-1" />
          <button
            type="button"
            data-mass-all=""
            className={linkButtonClass()}
            disabled={stale}
            onClick={() =>
              setSel(new Set(data.contractors.filter(massSelectable).map((c) => c.id)))
            }
          >
            {t('report.mass.all')}
          </button>
        </div>
        <div
          data-mass-list=""
          aria-busy={stale}
          className={`flex max-h-[340px] flex-col overflow-auto rounded-lg border border-line p-1 ${stale ? 'opacity-60' : ''}`}
        >
          {data.contractors.map((c) => {
            const can = massSelectable(c);
            const off = !c.assigned && !!c.why;
            return (
              <label
                key={c.id}
                data-mass-cp={c.id}
                data-mass-row={c.change ? 'chg' : c.assigned ? 'has' : off ? 'off' : 'new'}
                title={c.help ? compatText(c.help, t) : undefined}
                className={`${ROW} ${off ? 'opacity-50' : ''}`}
              >
                <input
                  type="checkbox"
                  className={BOX}
                  checked={(c.assigned && !c.change) || (can && sel.has(c.id))}
                  disabled={!can || stale}
                  onChange={(e) => toggle(c.id, e.target.checked)}
                />
                <span className="min-w-0">{c.name}</span>
                <span className="ml-auto text-[11px] text-faint tabular-nums" data-mass-note="">
                  {massRowNote(t, type, c, old)}
                </span>
                {!c.assigned && !off && c.gkedFit ? (
                  <Pill tone="ok" size="sm">
                    {t('report.mass.gked_fit')}
                  </Pill>
                ) : null}
                {c.change ? (
                  <Pill tone="info" size="sm">
                    {t('report.mass.change')}
                  </Pill>
                ) : null}
              </label>
            );
          })}
        </div>
        {summary ? (
          <div data-mass-will="">
            <Note icon="file">{summary}</Note>
          </div>
        ) : null}
        {queryError}
      </div>
      <ConfirmDialog
        open={ask}
        onClose={() => setAsk(false)}
        title={t('report.mass.ask.title')}
        text={massAskText(t, picked)}
        ok={t('report.mass.ask.ok')}
        onConfirm={() => void save()}
      />
    </Modal>
  );
}
