'use client';

import {
  bishkekDate,
  CP_FILL_MAX,
  cpFillNo,
  feeStartsEarly,
  importFee,
  pluralForm,
  type CpFillCol,
  type PhoneCode,
} from '@buhuchet/domain';
import { CP_PARAMS_REASON_MAX, CpBulkFillCurrent, CpBulkFillResult } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  CheckRow,
  EmptyState,
  Field,
  Hint,
  Icon,
  inputClass,
  MiniTable,
  Modal,
  Note,
  useToast,
} from '@buhuchet/ui';
import { useId, useRef, useState } from 'react';
import { api, callApi, type ApiResult } from '../api-client';
import { HEAD_CLASS, FIRST_CLASS, NUM, OFF_CELL, TABLE_CLASS, WRAP_CLASS } from '../kpi/kpi-table';
import { EX_WRAP, useExTable } from '../kpi/use-ex-table';
import { useErrorText, useT } from '../l10n/provider';
import { useShell } from '../shell/context';
import {
  FILL_COL_WIDTH,
  fillColLabel,
  fillCols,
  fillColsOn,
  fillCurrentText,
  fillKeyboard,
  fillLines,
  fillNeed,
  fillNoText,
  fillNumeric,
  fillServerErrors,
  fillSkippedLines,
  fillState,
  type FillCurrentRow,
  type FillRaw,
} from './bulk-fill-model';
import { MoneyBox } from './bulk-params-dialog';
import { paramsDoneText, rowDebt } from './bulk-params-model';
import { useContractorsRefresh } from './contractor-data';

/*
 * «Заполнить по списку» у выбранных контрагентов (доработки 10.12.2026, параметры оплаты, блок 1, пункт 3;
 * прототип v202 `cpFillDlg`): галочками — столбцы (без своего права столбец закрыт с «Нужно право «…»»),
 * таблица как в Excel — строка контрагент, столбец параметр, серым — текущее значение, пустая ячейка — «не
 * менять»; у архивного и разового ячейки, которые у него не меняются, закрыты. Неверная ячейка подсвечена с
 * причиной, «Далее» недоступно. Шаг 2 — «Деньги», «Что изменится» «было → станет» с долгом, «Пропускаются»;
 * «Применить» — одним запросом, сервер считает всё заново по свежим данным (отпечаток шага, как у
 * «Изменить параметры»); правила даты начала, которым нужны оплаты и сданные отчёты, проверяет сервер — его
 * ответ возвращается в ячейки.
 */

/** Текущие значения выбранных — до открытия окна (порядок — как в списке). */
export async function fillCurrent(ids: readonly string[]): Promise<ApiResult<CpBulkFillCurrent>> {
  const res = await callApi(() =>
    api.api.contractors['bulk-fill'].current.$post({ json: { ids: [...ids] } }),
  );
  return res.ok ? { ...res, data: CpBulkFillCurrent.parse(res.data) } : res;
}

export function BulkFillDialog({
  rows,
  over,
  codes,
  open,
  onClose,
  onDone,
}: {
  rows: readonly FillCurrentRow[];
  /** Выбрано больше, чем окно принимает: строк нет, в окне — предупреждение (как «Изменить параметры»). */
  over?: number;
  codes: readonly PhoneCode[];
  open: boolean;
  onClose: () => void;
  /** После «Применить»: снять галочки списка. */
  onDone: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useContractorsRefresh();
  const { access } = useShell();
  const id = useId();
  const today = bishkekDate(new Date());
  const can = (p: Parameters<typeof access.can>[0]) => access.can(p);
  const feeSeen = access.feature('fee') && access.can('fee');
  const shown = fillCols(feeSeen);
  const [on, setOn] = useState(() => fillColsOn(shown, can));
  // Введённое держится и в ссылке: таблица читает ячейки сразу после записи, до перерисовки.
  const rawRef = useRef<FillRaw>({});
  const [raw, setRaw] = useState<FillRaw>({});
  const [pre, setPre] = useState(false);
  const [reason, setReason] = useState('');
  const [server, setServer] = useState<ReadonlyMap<string, string>>(new Map());
  const [plan, setPlan] = useState<CpBulkFillResult | null>(null);
  // «Данные изменились» (ТЗ 10.12.2026, блок 4, п. 3): «Применить» ничего не записал, шаг — заново.
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const cols = shown.filter((c) => on.has(c));
  const o = { pre, today, codes };
  const state = fillState(t, rows, raw, on, { ...o, server });
  const n = over ?? rows.length;
  const tooMany = n > CP_FILL_MAX;
  const title = t(`cp.fill.title.${pluralForm(n)}`, { n });
  // Галочка «до заведения» — когда есть кому начислять раньше и включён столбец суммы (прототип `early`).
  const early =
    on.has('fee') &&
    rows.some(
      (r) =>
        r.fee &&
        !r.fee.fromStart &&
        feeStartsEarly({ oneOff: r.oneOff, start: r.start, createdOn: r.fee.createdOn }),
    );
  const missingReason = state.reasonNeeded && !reason.trim();

  const {
    wrapRef: exRef,
    layer: exLayer,
    stat: exStat,
    menu: exMenu,
  } = useExTable(
    {
      rows: rows.length,
      cols: cols.length,
      get: (r, c) => {
        const row = rows[r]!;
        const col = cols[c]!;
        const no = cpFillNo(col, row);
        const v = rawRef.current[row.id]?.[col] ?? '';
        return {
          t: v,
          n: fillNumeric(col) && v ? (importFee(v) ?? null) : null,
          ed: !no,
          why: no ? t('cp.fill.no_col', { col: fillColLabel(t, col), why: fillNoText(t, no) }) : '',
        };
      },
      key: (r, c) => `${rows[r]?.id}|${cols[c]}`,
      put: async (list) => {
        const next: Record<string, Partial<Record<CpFillCol, string>>> = { ...rawRef.current };
        const changed: { r: number; c: number }[] = [];
        const fixed: string[] = [];
        for (const x of list) {
          const row = rows[x.r];
          const col = cols[x.c];
          if (!row || !col) continue;
          const text = String(x.t).trim();
          const was = next[row.id]?.[col] ?? '';
          if (text === was) continue;
          const cells = { ...next[row.id] };
          if (text) cells[col] = text;
          else delete cells[col];
          next[row.id] = cells;
          changed.push({ r: x.r, c: x.c });
          fixed.push(`${row.id}|${col}`);
        }
        rawRef.current = next;
        setRaw(next);
        if (fixed.length) setServer((m) => new Map([...m].filter(([k]) => !fixed.includes(k))));
        setError(undefined);
        return { bad: [], changed };
      },
      label: (r, c) => `${rows[r]?.name ?? ''}: ${cols[c] ? fillColLabel(t, cols[c]) : ''}`,
      im: (_r, c) => fillKeyboard(cols[c] ?? 'note'),
      // Прототип `.fill-wrap .ex-in`: текст поля правки слева, у сумм и дня оплаты — справа.
      align: (_r, c) => (fillNumeric(cols[c] ?? 'note') ? 'right' : 'left'),
    },
    { enabled: open && !plan && cols.length > 0, hint: [[t('cp.fill.ex_hint')]] },
  );

  /** Запрос окна: без `apply` — «Что изменится», с `apply` — запись. */
  const send = async (apply: boolean, check?: string) => {
    setBusy(true);
    setError(undefined);
    const res = await callApi(() =>
      api.api.contractors['bulk-fill'].$post({
        json: {
          ids: rows.map((r) => r.id),
          rows: state.rows,
          fromStart: pre,
          reason: reason.trim(),
          cols,
          apply,
          ...(check ? { check } : {}),
        },
      }),
    );
    setBusy(false);
    if (!res.ok) {
      setError(errorText(res.error));
      return null;
    }
    const out = CpBulkFillResult.parse(res.data);
    // Неверные ячейки по свежим данным (дата начала, месяц ставки): ничего не записано — назад к таблице.
    if (out.errors.length) {
      setServer(fillServerErrors(t, rows, out.errors, pre));
      setPlan(null);
      setStale(false);
      return null;
    }
    return out;
  };
  const next = async () => {
    const out = await send(false);
    if (out) {
      setPlan(out);
      setStale(false);
    }
  };
  const apply = async () => {
    const out = await send(true, plan?.check);
    if (!out) return;
    if (out.stale) {
      setPlan(out);
      setStale(true);
      return;
    }
    refresh();
    onDone();
    onClose();
    toast(paramsDoneText(t, out));
  };

  if (plan) {
    const skipped = fillSkippedLines(t, plan.skipped);
    return (
      <Modal
        open={open}
        onClose={onClose}
        kind="form"
        size="wide"
        dirty
        title={title}
        sub={t('cp.params.sub_check')}
        footer={
          <>
            <button
              type="button"
              className={buttonClass('ghost')}
              data-cp-fill-back=""
              onClick={() => {
                setPlan(null);
                setStale(false);
                setError(undefined);
              }}
            >
              {t('cp.params.back')}
            </button>
            <div className="flex-1" />
            <button
              type="button"
              className={buttonClass('cta')}
              data-cp-fill-apply=""
              disabled={busy || plan.changed === 0}
              onClick={() => void apply()}
            >
              {t('cp.params.apply', { n: plan.changed })}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-3" data-cp-fill-plan="">
          {stale ? (
            <div data-cp-fill-stale="">
              <Note tone="warn" alert>
                {t('cp.params.stale')}
              </Note>
            </div>
          ) : null}
          <Note>{t('cp.params.note')}</Note>
          {plan.money ? <MoneyBox money={plan.money} /> : null}
          <Box title={t('cp.fill.changes', { n: plan.changed })}>
            {plan.rows.length ? (
              <div data-cp-fill-rows="">
                <MiniTable
                  label={t('cp.fill.changes', { n: plan.changed })}
                  empty=""
                  columns={[
                    { key: 'cp', label: t('cp.params.col.cp') },
                    { key: 'change', label: t('cp.params.col.change') },
                    ...(plan.money
                      ? [{ key: 'debt', label: t('cp.params.col.debt'), numeric: true }]
                      : []),
                  ]}
                  rows={plan.rows.map((r) => {
                    const debt = rowDebt(r);
                    return {
                      key: r.id,
                      wide: ['change'],
                      cells: {
                        cp: r.name,
                        change: (
                          <span className="whitespace-pre-line" data-cp-fill-row={r.id}>
                            {fillLines(t, r.lines, o).join('\n')}
                          </span>
                        ),
                        debt: debt ? (
                          <span className="tabular-nums" data-cp-fill-row-debt={r.id}>
                            {debt.from} → <b>{debt.to}</b>
                          </span>
                        ) : (
                          <span className="text-faint">{t('cp.params.row.same')}</span>
                        ),
                      },
                    };
                  })}
                />
                {plan.rowsTotal > plan.rows.length ? (
                  <Hint>{t('cp.params.rows_more', { n: plan.rows.length })}</Hint>
                ) : null}
              </div>
            ) : (
              <span className="text-faint">{t('cp.fill.none')}</span>
            )}
          </Box>
          {plan.skipped.length ? (
            <Box title={t('cp.params.skipped', { n: plan.skipped.length })}>
              <ul
                className="m-0 flex list-disc flex-col gap-1 pl-5 text-[13px]"
                data-cp-fill-skipped=""
              >
                {skipped.lines.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
                {skipped.more ? (
                  <li className="text-faint">{t('cp.params.skipped_more', { n: skipped.more })}</li>
                ) : null}
              </ul>
            </Box>
          ) : null}
          {error ? (
            <Note tone="bad" alert>
              {error}
            </Note>
          ) : null}
        </div>
      </Modal>
    );
  }

  if (tooMany) {
    return (
      <Modal
        open={open}
        onClose={onClose}
        kind="form"
        size="wide"
        title={title}
        sub={t('cp.fill.sub')}
        footer={
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
        }
      >
        <Note tone="warn" data-cp-fill-too-many="">
          {t('cp.params.too_many', { max: CP_FILL_MAX })}
        </Note>
      </Modal>
    );
  }

  const footNote = state.bad
    ? t('cp.fill.errors', { n: state.bad })
    : missingReason
      ? t('cp.params.err.reason')
      : '';

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="wide"
      dirty={Object.keys(raw).length > 0}
      title={title}
      sub={t('cp.fill.sub')}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <div className="flex-1" />
          {footNote ? (
            <span className="text-[12.5px] text-muted" data-cp-fill-foot="">
              {footNote}
            </span>
          ) : null}
          <button
            type="button"
            className={buttonClass('cta')}
            data-cp-fill-next=""
            disabled={busy || !cols.length || state.bad > 0 || missingReason}
            onClick={() => void next()}
          >
            {t('cp.params.next')}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-cp-fill-form="">
        <div
          className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-x-[18px] max-md:grid-cols-1"
          data-cp-fill-cols=""
        >
          {shown.map((col) => {
            const need = fillNeed(t, col, can);
            return (
              <CheckRow
                key={col}
                kind="check"
                compact
                plain
                disabled={!!need}
                checked={!need && on.has(col)}
                onChange={(v) => {
                  const s = new Set(on);
                  if (v) s.add(col);
                  else s.delete(col);
                  setOn(s);
                  setError(undefined);
                }}
                data-cp-fill-col={col}
                label={
                  <>
                    {fillColLabel(t, col)}
                    {need ? <span className="text-faint"> — {need}</span> : null}
                  </>
                }
              />
            );
          })}
        </div>
        {early ? (
          <CheckRow
            kind="check"
            compact
            plain
            checked={pre}
            onChange={(v) => {
              setPre(v);
              setServer((m) => new Map([...m].filter(([k]) => !k.endsWith('|from'))));
            }}
            data-cp-fill-pre=""
            label={t('cp.fill.pre')}
          >
            <Hint>{t('cp.fill.pre_hint')}</Hint>
          </CheckRow>
        ) : null}
        {cols.length ? (
          <>
            {exStat}
            <div
              ref={exRef}
              className={`${WRAP_CLASS} ${EX_WRAP} md:max-h-[56vh]`}
              data-no-swipe=""
              data-cp-fill-table=""
            >
              {exLayer}
              <table className={TABLE_CLASS}>
                <thead>
                  <tr>
                    <th
                      className={`${HEAD_CLASS} ${FIRST_CLASS} z-[3] min-w-[190px] max-md:min-w-[140px]`}
                    >
                      {t('cp.fill.col.cp')}
                    </th>
                    {cols.map((col, c) => (
                      <th
                        key={col}
                        className={`${HEAD_CLASS} ${fillNumeric(col) ? NUM : ''}`}
                        style={{ minWidth: FILL_COL_WIDTH[col] }}
                        data-exc={c}
                        title={t('kpi.ex.select_col')}
                      >
                        {fillColLabel(t, col)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, r) => (
                    <tr key={row.id} data-cp-fill-line={row.id}>
                      <td className={`${FIRST_CLASS} bg-pane-alt! whitespace-normal!`} data-exr={r}>
                        <b>{row.name}</b>
                        <div className="text-[11.5px] text-faint">
                          {t('cp.fill.inn', { inn: row.inn || '—' })}
                        </div>
                      </td>
                      {cols.map((col, c) => {
                        const no = cpFillNo(col, row);
                        const v = raw[row.id]?.[col] ?? '';
                        const bad = state.errors.get(row.id)?.[col];
                        return (
                          <td
                            key={col}
                            data-sr={r}
                            data-sc={c}
                            data-cp-fill-cell={`${row.id}|${col}`}
                            {...(no ? { 'data-kno': '' } : {})}
                            {...(bad ? { 'data-cp-fill-bad': '' } : {})}
                            title={no ? t('cp.fill.no', { why: fillNoText(t, no) }) : bad}
                            className={`max-w-[260px] overflow-hidden text-ellipsis whitespace-nowrap ${fillNumeric(col) ? NUM : ''} ${no ? OFF_CELL : bad ? 'bg-danger-bg! text-danger' : ''}`}
                          >
                            {no ? (
                              <span className="text-faint">—</span>
                            ) : v && bad ? (
                              <span className="inline-flex items-center gap-1">
                                {v}
                                <Icon name="alert" size="sm" />
                              </span>
                            ) : v ? (
                              v
                            ) : (
                              <span className="text-faint">{fillCurrentText(t, col, row, o)}</span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <EmptyState
            icon="table"
            title={t('cp.fill.empty_title')}
            text={t('cp.fill.empty_text')}
          />
        )}
        <Field
          id={`${id}-reason`}
          label={t('cp.params.reason')}
          full
          required={state.reasonNeeded}
          hint={t(state.reasonNeeded ? 'cp.fill.reason_req' : 'cp.params.reason_opt')}
        >
          {(c) => (
            <input
              {...c}
              type="text"
              data-cp-fill-reason=""
              maxLength={CP_PARAMS_REASON_MAX}
              placeholder={t('cp.fill.reason_ph')}
              className={inputClass()}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </Field>
        <Hint>{t('cp.fill.hint')}</Hint>
        {error ? (
          <Note tone="bad" alert>
            {error}
          </Note>
        ) : null}
      </div>
      {exMenu}
    </Modal>
  );
}
