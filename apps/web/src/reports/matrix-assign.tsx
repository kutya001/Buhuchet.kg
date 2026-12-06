'use client';

import { formatDateRu, pluralForm } from '@buhuchet/domain';
import {
  AssignmentBulkResult,
  AssignmentPeriods,
  AssignmentSaved,
  type ReportMatrix,
} from '@buhuchet/shared';
import {
  buttonClass,
  CHECKBOX_CLASS,
  CheckRow,
  Hint,
  Icon,
  inputClass,
  Modal,
  Note,
  PHONE_QUERY,
  useMediaQuery,
  useToast,
} from '@buhuchet/ui';
import { keepPreviousData, queryOptions, useQuery } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { api, apiFailure, callApi } from '../api-client';
import { useErrorText, useFailText, useT } from '../l10n/provider';
import { useShell } from '../shell/context';

type Contractor = ReportMatrix['rows'][number]['contractor'];
type Type = ReportMatrix['types'][number];

/** Контрагент и вид клетки «Кто что сдаёт», для которых открыто окно. */
export interface MatrixAssignTarget {
  cp: Contractor;
  type: Type;
}

/**
 * Окно «С какого периода создавать отчёты?» (доработки 03.12.2026; прототип v184 `mxAsgDlg`): текущий
 * период, прошлые на выбор и отчёты, которые будут созданы, — с сервера. `fromMonth` — прошлый период.
 */
export function matrixPeriodsQuery(cp: string, type: string, fromMonth: string | null) {
  return queryOptions({
    queryKey: ['reports', 'matrix-periods', cp, type, fromMonth ?? ''],
    queryFn: async () => {
      const res = await api.api.assignments.periods.$get({
        query: {
          contractorId: cp,
          reportTypeCode: type,
          ...(fromMonth ? { fromMonth } : {}),
        },
      });
      if (!res.ok) throw await apiFailure(res);
      return AssignmentPeriods.parse(await res.json());
    },
    staleTime: 0,
  });
}

/** Назначить из сетки сразу, как до доработки: с периода, за который сегодня должен быть отчёт. */
export async function assignFromCurrent(target: MatrixAssignTarget) {
  return callApi(() =>
    api.api.assignments.bulk.$post({
      json: {
        reportTypeCode: target.type.code,
        contractorIds: [target.cp.id],
        rate: target.type.defaultRate,
      },
    }),
  );
}

/**
 * Строка выбора периода — как `.check-row` прототипа: отступы 8 px и черта между строками; текст — как
 * у подписи поля (`.fld>label`: строки лежат прямо в поле окна): 12 px, полужирный, серый.
 */
const ROW =
  'flex items-center gap-2.5 border-b border-line py-2 text-[12px] font-semibold tracking-[.01em] text-muted last:border-b-0';

// ОТКЛОНЕНИЕ: docs/deviations.md#О-129
/**
 * Окно галочки «Кто что сдаёт» (прототип v184 `mxAsgDlg`): «С текущего периода (…)» — как прежняя
 * галочка; «С прошлого периода» — один из прошлых периодов вида (у ежемесячного 12, квартального 4,
 * полугодового и годового 2, не раньше начала обслуживания), прошлые отчёты — «К сдаче» или сразу
 * сданными. «Будут созданы отчёты: … — срок … (просрочен)». «Отмена» ничего не назначает, Enter —
 * «Назначить». `initial` — ответ сервера, с которым окно открыли (фокус сразу в выборе периода).
 */
export function MatrixAssignDialog({
  open,
  target,
  initial,
  onClose,
  onDone,
}: {
  open: boolean;
  target: MatrixAssignTarget;
  initial: AssignmentPeriods;
  onClose: () => void;
  /** После запроса «Назначить»: перечитать сетку. */
  onDone: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const failText = useFailText();
  const { access } = useShell();
  const id = useId();
  const phone = useMediaQuery(PHONE_QUERY);
  const box = useRef<HTMLDivElement>(null);
  const { cp, type } = target;
  const [old, setOld] = useState(false);
  const [from, setFrom] = useState(initial.past[0]?.periodStart ?? '');
  const [mark, setMark] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fromMonth = old && from ? from : null;
  // С текущего — ответ, с которым окно открыли; с прошлого — запрос на выбранный период.
  const query = useQuery({
    ...matrixPeriodsQuery(cp.id, type.code, fromMonth),
    placeholderData: keepPreviousData,
    enabled: fromMonth !== null,
  });
  const view = (fromMonth && query.data) || initial;
  const current = view.current.periodStart;
  // Прошлые отчёты, которые будут созданы: только тогда — «Сразу отметить сданными».
  const pastCreated = old && view.created.some((r) => r.periodStart < current);

  const assign = async () => {
    if (busy || (fromMonth && query.isFetching)) return;
    setBusy(true);
    setError(null);
    if (!fromMonth) {
      const res = await assignFromCurrent(target);
      setBusy(false);
      onDone();
      if (!res.ok) return setError(errorText(res.error));
      onClose();
      if (!AssignmentBulkResult.parse(res.data).done)
        return void toast(t('report.matrix.skipped', { type: type.shortName }), {
          bad: true,
          icon: 'alert',
        });
      return void toast(t('report.matrix.assigned', { type: type.shortName, cp: cp.name }), {
        icon: 'matrix',
      });
    }
    const res = await callApi(() =>
      api.api.assignments.$post({
        json: {
          contractorId: cp.id,
          reportTypeCode: type.code,
          fromMonth,
          rate: type.defaultRate,
          markPast: pastCreated && mark,
          matrix: true,
        },
      }),
    );
    setBusy(false);
    onDone();
    if (!res.ok) return setError(errorText(res.error));
    onClose();
    const { past } = AssignmentSaved.parse(res.data);
    toast(
      past
        ? t('report.matrix.assigned_past', {
            type: type.shortName,
            cp: cp.name,
            count: t(`report.count.${pluralForm(past)}`, { n: past }),
          })
        : t('report.matrix.assigned', { type: type.shortName, cp: cp.name }),
      { icon: 'matrix' },
    );
  };

  // Enter в окне — «Назначить» (прототип: `el.onkeydown`), кроме нажатия на кнопку. Слушаем документ:
  // окно ставит фокус и на себя, а не только в поля, и тогда нажатие до тела окна не доходит.
  const onEnter = useEffectEvent(() => void assign());
  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      const win = box.current?.closest('[data-window]');
      const el = e.target as HTMLElement;
      if (e.key !== 'Enter' || e.defaultPrevented || !win) return;
      if (el.closest('[data-window]') !== win || el.closest('button,textarea')) return;
      e.preventDefault();
      onEnter();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);
  // Фокус при открытии — на «С текущего периода», только на ПК (прототип: `if(!isMobile())`). Кадром
  // позже: окно сначала ставит фокус само.
  useEffect(() => {
    if (!open || phone) return;
    const frame = requestAnimationFrame(() =>
      box.current
        ?.querySelector<HTMLInputElement>('[data-mx-k]:checked')
        ?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(frame);
    // Только при открытии: дальше фокус остаётся там, где его оставил пользователь.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const created = view.created.map((r) =>
    t(r.late ? 'report.mx.will_late' : 'report.mx.will_item', {
      period: r.label,
      date: formatDateRu(r.due),
    }),
  );
  const near = initial.past[0];

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="mid"
      title={t('report.mx.title', { type: type.shortName })}
      sub={t('report.mx.sub', { cp: cp.name, name: type.name })}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            data-mx-ok=""
            className={buttonClass('cta')}
            disabled={busy}
            onClick={() => void assign()}
          >
            {t('report.mx.ok')}
          </button>
        </>
      }
    >
      <div ref={box} className="flex flex-col gap-3" data-mx-dialog={type.code}>
        {/* Поле формы, как `.fld` прототипа: выбор периода — ввод, окно спросит «Закрыть без сохранения?». */}
        <div
          role="radiogroup"
          data-field=""
          aria-labelledby={`${id}-ask`}
          className="flex min-w-0 flex-col gap-[5px]"
        >
          <span id={`${id}-ask`} className="text-[12px] font-semibold tracking-[.01em] text-muted">
            {t('report.mx.ask')}
          </span>
          <label className={`${ROW} cursor-pointer`}>
            <input
              type="radio"
              name={`${id}-k`}
              data-mx-k="cur"
              className={CHECKBOX_CLASS}
              checked={!old}
              onChange={() => {
                setOld(false);
                setError(null);
              }}
            />
            {t('report.mx.cur', { period: view.current.label })}
          </label>
          <label className={`${ROW} ${initial.past.length ? 'cursor-pointer' : ''}`}>
            <input
              type="radio"
              name={`${id}-k`}
              data-mx-k="old"
              className={CHECKBOX_CLASS}
              checked={old}
              disabled={!initial.past.length}
              onChange={() => {
                setOld(true);
                setError(null);
                // Как прототип после перерисовки: на ПК фокус — в список прошлых периодов.
                if (!phone) {
                  requestAnimationFrame(() =>
                    box.current
                      ?.querySelector<HTMLSelectElement>('[data-mx-from]')
                      ?.focus({ preventScroll: true }),
                  );
                }
              }}
            />
            <span className="flex min-w-0 flex-col">
              {t('report.mx.old')}
              {initial.past.length ? null : (
                <Hint>{t('report.mx.no_past', { date: formatDateRu(initial.since) })}</Hint>
              )}
            </span>
          </label>
          {initial.past.length ? (
            <div className="pt-0.5 pb-1 pl-[30px]">
              <select
                aria-label={t('report.mx.past')}
                data-mx-from=""
                className={`${inputClass({ full: false })} w-full max-w-[260px] cursor-pointer`}
                disabled={!old}
                value={from}
                onChange={(e) => {
                  setFrom(e.target.value);
                  setError(null);
                }}
              >
                {initial.past.map((p) => (
                  <option key={p.periodStart} value={p.periodStart}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {near && initial.nearDue ? (
            <Hint>
              <span className="inline-flex items-start gap-1.5" data-mx-near="">
                <Icon name="info" className="mt-px flex-none" />
                {t('report.mx.near', { period: near.label, date: formatDateRu(initial.nearDue) })}
              </span>
            </Hint>
          ) : null}
        </div>
        <div data-mx-will="">
          <Note icon="file">
            {created.length
              ? t('report.mx.will', { list: created.join(', ') })
              : t('report.mx.none')}
          </Note>
        </div>
        {pastCreated ? (
          <CheckRow
            checked={mark}
            onChange={setMark}
            data-mx-mark=""
            plain
            label={t(access.reportConfirm ? 'cp.asg.mark_confirm' : 'cp.asg.mark')}
          >
            <Hint>{t('report.mx.mark_hint')}</Hint>
          </CheckRow>
        ) : null}
        {error || (fromMonth && query.isError) ? (
          <Note tone="bad" alert>
            {error ?? failText(query.error)}
          </Note>
        ) : null}
      </div>
    </Modal>
  );
}
