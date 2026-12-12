'use client';

import {
  AssignmentBulkResult,
  AssignmentEnded,
  AssignmentEndPreview,
  type AssignmentPeriods,
  type ReportDrop,
  type ReportMatrix,
  type ReportMatrixPlace,
} from '@buhuchet/shared';
import { formatDateRu, type StatusTone } from '@buhuchet/domain';
import {
  EmptyState,
  FloatingPanel,
  Note,
  NothingFound,
  STATUS_TONE,
  StatusPill,
  Tag,
  useToast,
} from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { api, callApi } from '../api-client';
import { openContractorCard, useContractorCardOn } from '../contractors/card-store';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { useErrorText, useFailText, useT } from '../l10n/provider';
import { SEARCH_DELAY_MS, useDebounced } from '../lists/use-list-page';
import { useShell } from '../shell/context';
import { statusPillView } from '../status/status-view';
import { useMassAssign } from './mass-assign';
import { DropConfirmDialog, droppedText } from './report-drop';
import {
  assignFromCurrent,
  MatrixAssignDialog,
  matrixPeriodsQuery,
  type MatrixAssignTarget,
} from './matrix-assign';
import { useReportActions, useReportAddRequest } from './report-actions';
import { reportMatrixQuery, useReportsRefresh } from './reports-data';

type Row = ReportMatrix['rows'][number];
type Type = ReportMatrix['types'][number];

/**
 * Снять назначение (прототип v193 `unassignDlg`): контрагент, вид и уже созданные отчёты вида, которые
 * можно убрать; `n` — номер открытия (свои галочки у каждого окна).
 */
interface Unassign {
  cp: Row['contractor'];
  type: Type;
  assignment: { id: string; version: number };
  counts: AssignmentEndPreview;
  open: boolean;
  n: number;
}

const CELL = 'border-b border-line px-2 py-1.5 text-center whitespace-nowrap';
// Закреплённые шапка, первый столбец и «Назначено» непрозрачны и стоят поверх клеток: галочки уходят под
// них при прокрутке (доработки 03.12.2026, часть А, П4; прототип v188 `.mx … z-index`).
const HEAD_CELL = `${CELL} sticky top-0 z-[3] min-w-[76px] bg-pane-alt text-[11.5px] font-[650] text-muted`;
const ROW_HEAD = `${CELL} sticky left-0 max-w-[240px] overflow-hidden border-r text-left font-semibold text-ellipsis`;
const FOOT_CELL = `${CELL} sticky bottom-0 bg-pane-alt text-[12px] font-bold`;
// Заштрихованная клетка: вид не подходит по режиму или форме собственности (`.mx td.na`); под курсором —
// цветом строки и с курсором-вопросом (прототип v188 `.mx td.na:hover`). Цвета — переменными темы
// `--bu-*`: `--color-*` у `@theme inline` в страницу не попадают.
const NA =
  'relative cursor-help bg-[repeating-linear-gradient(135deg,transparent_0_5px,var(--bu-sel)_5px_6px)] hover:bg-[repeating-linear-gradient(135deg,var(--bu-row-hover)_0_5px,var(--bu-sel)_5px_6px)]';
// Строка под курсором: клетки — цветом строки, штриховка остаётся только у клетки под курсором (прототип
// `.mx tbody tr:hover td` перебивает `.mx td.na`, а `.mx td.na:hover` — его); закреплённый первый
// столбец — цветом строки поверх своего непрозрачного фона.
const ROW_HOVER =
  '[&_tbody_tr:hover>td]:bg-row-hover [&_tbody_tr:hover>td:not(:hover)]:bg-none [&_tbody_tr:hover>th]:bg-[linear-gradient(var(--bu-row-hover),var(--bu-row-hover)),linear-gradient(var(--bu-raised),var(--bu-raised))]';
const HOVER_QUERY = '(hover: hover) and (min-width: 768px)';
const HOVER_OPEN_MS = 300;
const HOVER_CLOSE_MS = 220;

/** Место прокрутки сетки: после окна контрагента, назначения и смены вкладки — то же (прототип v188 `S.mxSc`). */
let matrixScroll: { left: number; top: number } | null = null;

/** Подсказка заштрихованной клетки: у какой клетки, чем открыта (наведением уход закрывает). */
interface NaTip {
  key: string;
  anchor: HTMLElement;
  by: 'hover' | 'click';
  cp: Row['contractor'];
  type: Type;
  help: NonNullable<Row['cells'][number]['help']>;
}

/**
 * Вкладка «Кто что сдаёт» (ТЗ «Назначение отчётов контрагентам» → «Вкладка «Кто что сдаёт»»; прототип
 * modules/reports.js, `renderMatrix`): сетка контрагенты × подключённые виды с поиском оболочки.
 * Галочка открывает окно «С какого периода создавать отчёты?» (доработки 03.12.2026, прототип v184):
 * с текущего периода или с прошлого; разовый вид, внутренняя отчётность и вид с периодом у каждого
 * назначения назначаются сразу, с периода, за который сегодня должен быть отчёт. Снятая — после
 * вопроса «Снять назначение» с числом будущих несданных отчётов завершает назначение. Неподходящие
 * клетки заштрихованы, у отключённого в каталоге вида новое назначение не ставится; без права
 * «Назначать отчёты» галочки только видны. Внизу — сколько контрагентов сдаёт каждый вид.
 */
export function ReportMatrixTab() {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const failText = useFailText();
  const { search, clearSearch, access } = useShell();
  const refresh = useReportsRefresh();
  const q = useDebounced(search.trim(), SEARCH_DELAY_MS);
  const query = useQuery(reportMatrixQuery(q));
  const reports = useReportActions();
  const mass = useMassAssign();
  useReportAddRequest({ adhoc: reports.newReport, mass: mass.open });
  const can = access.can('assign');
  // Название открывает окно контрагента только с правом «Просматривать контрагентов», как ссылки в других модулях.
  const cardOn = useContractorCardOn();
  // Клетки, по которым запрос ещё идёт: повторное нажатие не шлёт второй запрос.
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const [unassign, setUnassign] = useState<Unassign | null>(null);
  const [asg, setAsg] = useState<DialogSlot<{
    target: MatrixAssignTarget;
    initial: AssignmentPeriods;
  }> | null>(null);
  const client = useQueryClient();
  const [tip, setTip] = useState<NaTip | null>(null);
  const tipTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const closeTip = useCallback(() => setTip(null), []);
  useEffect(() => () => clearTimeout(tipTimer.current), []);
  const box = useRef<HTMLDivElement>(null);
  const hasRows = !!query.data?.rows.length;
  // Сетка появилась — на прежнее место прокрутки.
  useEffect(() => {
    const el = box.current;
    if (!hasRows || !el || !matrixScroll) return;
    el.scrollLeft = matrixScroll.left;
    el.scrollTop = matrixScroll.top;
  }, [hasRows]);

  // Почему вид не подходит: на ПК — при наведении, нажатием — везде (прототип v188 `.tip-h`, `data-mxw`).
  const tipOf = (el: HTMLElement, cp: Row['contractor'], type: Type, help: NaTip['help']) => ({
    key: `${cp.id}|${type.code}`,
    anchor: el,
    cp,
    type,
    help,
  });
  const naEnter = (
    e: PointerEvent<HTMLElement>,
    cp: Row['contractor'],
    type: Type,
    help: NaTip['help'],
  ) => {
    if (e.pointerType !== 'mouse' || !window.matchMedia(HOVER_QUERY).matches) return;
    clearTimeout(tipTimer.current);
    const next = tipOf(e.currentTarget, cp, type, help);
    if (tip?.key === next.key) return;
    tipTimer.current = setTimeout(
      () => setTip((v) => (v?.by === 'click' ? v : { ...next, by: 'hover' })),
      HOVER_OPEN_MS,
    );
  };
  const naLeave = () => {
    clearTimeout(tipTimer.current);
    if (tip?.by !== 'hover') return;
    tipTimer.current = setTimeout(
      () => setTip((v) => (v?.by === 'hover' ? null : v)),
      HOVER_CLOSE_MS,
    );
  };
  const naClick = (el: HTMLElement, cp: Row['contractor'], type: Type, help: NaTip['help']) => {
    clearTimeout(tipTimer.current);
    setTip({ ...tipOf(el, cp, type, help), by: 'click' });
  };

  const once = async (key: string, send: () => Promise<void>) => {
    if (pending.has(key)) return;
    setPending((p) => new Set(p).add(key));
    try {
      await send();
    } finally {
      setPending((p) => {
        const next = new Set(p);
        next.delete(key);
        return next;
      });
    }
  };

  const assign = (cp: Row['contractor'], type: Type) =>
    once(`${cp.id}|${type.code}`, async () => {
      if (!type.direct) {
        // Окно открывается с загруженными периодами — фокус сразу в выборе периода.
        try {
          const initial = await client.fetchQuery(matrixPeriodsQuery(cp.id, type.code, null));
          setAsg(openSlot({ target: { cp, type }, initial }));
        } catch (e) {
          refresh();
          toast(failText(e), { bad: true });
        }
        return;
      }
      const res = await assignFromCurrent({ cp, type });
      refresh();
      if (!res.ok) return void toast(errorText(res.error), { bad: true });
      const result = AssignmentBulkResult.parse(res.data);
      if (!result.done)
        return void toast(t('report.matrix.skipped', { type: type.shortName }), {
          bad: true,
          icon: 'alert',
        });
      toast(t('report.matrix.assigned', { type: type.shortName, cp: cp.name }), {
        icon: 'matrix',
      });
    });

  const askEnd = (cp: Row['contractor'], type: Type, assignment: Unassign['assignment']) =>
    once(`${cp.id}|${type.code}`, async () => {
      const res = await callApi(() =>
        api.api.assignments[':id']['end-preview'].$get({ param: { id: assignment.id } }),
      );
      if (!res.ok) {
        refresh();
        return void toast(errorText(res.error), { bad: true });
      }
      const counts = AssignmentEndPreview.parse(res.data);
      setUnassign((x) => ({ cp, type, assignment, counts, open: true, n: (x?.n ?? 0) + 1 }));
    });

  // ОТКЛОНЕНИЕ: docs/deviations.md#Б-9
  const end = (u: Unassign, drop: ReportDrop) =>
    once(`${u.cp.id}|${u.type.code}`, async () => {
      const res = await callApi(() =>
        api.api.assignments[':id'].end.$post({
          param: { id: u.assignment.id },
          json: { version: u.assignment.version, drop },
        }),
      );
      refresh();
      if (!res.ok) return void toast(errorText(res.error), { bad: true });
      const { deleted, past } = AssignmentEnded.parse(res.data);
      toast(t('report.unassign.done') + (deleted ? `; ${droppedText(t, deleted, past)}` : ''), {
        icon: 'ban',
      });
    });

  const onCell = (row: Row, type: Type, cell: Row['cells'][number], on: boolean) => {
    if (on && !type.active)
      return void toast(t('report.matrix.inactive'), { bad: true, icon: 'alert' });
    if (on) return void assign(row.contractor, type);
    if (cell.assignment) void askEnd(row.contractor, type, cell.assignment);
  };

  const data = query.data;
  return (
    <div className="flex flex-col gap-3.5" data-report-matrix="">
      <Note>
        {t('report.matrix.note')}
        {can ? null : (
          <>
            {' '}
            <b>{t('report.matrix.no_right')}</b>
          </>
        )}
      </Note>
      {query.isError && !data ? <Note tone="bad">{failText(query.error)}</Note> : null}
      {data && !data.rows.length && q ? (
        <NothingFound
          title={t('grid.not_found')}
          resetLabel={t('grid.reset_filters')}
          onReset={clearSearch}
        />
      ) : null}
      {data && !data.rows.length && !q ? (
        <EmptyState
          icon="building"
          title={t('report.matrix.empty')}
          text={t('report.matrix.empty_text')}
        />
      ) : null}
      {data?.rows.length ? (
        <div
          ref={box}
          data-matrix=""
          onScroll={(e) => {
            matrixScroll = { left: e.currentTarget.scrollLeft, top: e.currentTarget.scrollTop };
          }}
          className="max-h-[max(360px,calc(100dvh_-_300px))] overflow-auto rounded-xl border border-line bg-raised"
        >
          <table
            className={`bu-vlines-all border-separate border-spacing-0 text-[13px] ${ROW_HOVER}`}
          >
            <thead>
              <tr>
                <th className={`${ROW_HEAD} top-0 z-[5] bg-pane-alt text-[11.5px] text-muted`}>
                  {t('report.matrix.cp')}
                </th>
                {data.types.map((x) => (
                  <th key={x.code} title={x.name} className={HEAD_CELL}>
                    {x.shortName}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <tr key={row.contractor.id} data-matrix-cp={row.contractor.id}>
                  <th className={`${ROW_HEAD} z-[2] bg-raised`}>
                    {/* Название — окно контрагента на «Основном» (доработки 03.12.2026, часть А, П5). */}
                    {cardOn ? (
                      <button
                        type="button"
                        data-matrix-open={row.contractor.id}
                        title={t('report.matrix.open_cp', { cp: row.contractor.name })}
                        onClick={() => openContractorCard({ id: row.contractor.id }, 'main')}
                        className="block max-w-[230px] cursor-pointer overflow-hidden rounded text-left font-semibold text-ellipsis whitespace-nowrap text-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                      >
                        {row.contractor.name}
                      </button>
                    ) : (
                      <div className="max-w-[230px] overflow-hidden font-semibold text-ellipsis whitespace-nowrap text-ink">
                        {row.contractor.name}
                      </div>
                    )}
                    <div className="text-[11.5px] font-[450] text-faint">
                      {row.contractor.regime || t('report.matrix.no_regime')}
                    </div>
                  </th>
                  {data.types.map((type, i) => {
                    const cell = row.cells[i] ?? {
                      assignment: null,
                      why: null,
                      help: null,
                      places: null,
                    };
                    const na = !!cell.why && !cell.assignment;
                    const key = `${row.contractor.id}|${type.code}`;
                    const help = na ? cell.help : null;
                    return (
                      <td
                        key={type.code}
                        {...(na ? { 'data-na': type.code } : { title: cell.why ?? type.name })}
                        className={`${CELL} ${na ? NA : ''}`}
                        onPointerEnter={
                          help ? (e) => naEnter(e, row.contractor, type, help) : undefined
                        }
                        onPointerLeave={help ? naLeave : undefined}
                        onClick={
                          help
                            ? (e) => naClick(e.currentTarget, row.contractor, type, help)
                            : undefined
                        }
                      >
                        <input
                          type="checkbox"
                          data-matrix-cell={type.code}
                          className={`m-0 h-4 w-4 cursor-pointer accent-accent disabled:cursor-default ${na ? 'pointer-events-none' : ''}`}
                          checked={!!cell.assignment}
                          disabled={!can || na || pending.has(key)}
                          aria-label={t('report.matrix.cell', {
                            type: type.shortName,
                            cp: row.contractor.name,
                          })}
                          onChange={(e) => onCell(row, type, cell, e.target.checked)}
                        />
                        {cell.places ? (
                          <PlacesChip
                            rows={cell.places}
                            type={type}
                            cp={row.contractor}
                            onOpen={(id) => reports.openCard({ id })}
                          />
                        ) : null}
                        {tip?.key === key ? (
                          <FloatingPanel
                            anchor={tip.anchor}
                            label={t('report.matrix.na_label', { type: type.shortName })}
                            onClose={closeTip}
                          >
                            <div
                              data-matrix-tip={type.code}
                              className="max-w-[340px] text-left text-[13px] leading-[1.45] whitespace-normal"
                            >
                              <b>{t('report.matrix.na_head')}</b>{' '}
                              {t('report.matrix.na_text', {
                                type: tip.type.shortName,
                                cp: tip.cp.name,
                              })}
                              <br />
                              {tip.help.why}
                              <br />
                              <b>{t('report.compat.todo_label')}</b> {tip.help.todo}
                            </div>
                          </FloatingPanel>
                        ) : null}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th className={`${FOOT_CELL} left-0 z-[5]`}>{t('report.matrix.total')}</th>
                {data.types.map((x, i) => (
                  <td key={x.code} className={`${FOOT_CELL} z-[3]`} data-matrix-total={x.code}>
                    {data.rows.filter((r) => r.cells[i]?.assignment).length}
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      ) : null}
      {unassign ? (
        <DropConfirmDialog
          key={`unassign-${unassign.n}`}
          open={unassign.open}
          onClose={() => setUnassign({ ...unassign, open: false })}
          title={t('report.unassign.title', { types: unassign.type.shortName })}
          text={t('report.unassign.text', {
            cp: unassign.cp.name,
            types: unassign.type.shortName,
          })}
          counts={unassign.counts}
          name={() => unassign.type.shortName}
          ok={t('report.unassign.ok')}
          danger
          onConfirm={(drop) => void end(unassign, drop)}
          data-unassign=""
        />
      ) : null}
      {asg ? (
        <MatrixAssignDialog
          key={`mx-${asg.n}`}
          open={asg.open}
          target={asg.data.target}
          initial={asg.data.initial}
          onClose={() => setAsg(closeSlot)}
          onDone={refresh}
        />
      ) : null}
      {mass.dialog}
      {reports.dialogs}
    </div>
  );
}

/**
 * Число отчётов по районам в клетке (доработки 11.12.2026, места учёта, П4; прототип v210 `mxPlChip`, `mxPlPop`):
 * цвет — худший статус (просрочен — красный), нажатие — список по районам; строка открывает отчёт.
 */
function PlacesChip({
  rows,
  type,
  cp,
  onOpen,
}: {
  rows: ReportMatrixPlace[];
  type: Type;
  cp: Row['contractor'];
  onOpen: (id: string) => void;
}) {
  const t = useT();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const worst = matrixWorst(rows);
  const tone: StatusTone = !worst
    ? 'gray'
    : worst.overdue
      ? 'red'
      : statusPillView(t, 'report', worst.status).tone;
  return (
    <>
      <button
        type="button"
        data-matrix-places={type.code}
        title={t(worst?.overdue ? 'report.matrix.pl_tip_over' : 'report.matrix.pl_tip', {
          n: rows.length,
        })}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
        className={`ml-1.5 inline-flex min-h-5 cursor-pointer items-center rounded-full px-[7px] align-middle text-[11.5px] font-bold focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${STATUS_TONE[tone].pill}`}
      >
        {rows.length}
      </button>
      {anchor ? (
        <FloatingPanel
          anchor={anchor}
          label={t('report.matrix.pl_count', { n: rows.length })}
          onClose={() => setAnchor(null)}
        >
          <div
            data-matrix-places-list={type.code}
            className="min-w-[260px] max-w-[340px] text-left text-[13px] leading-[1.45] whitespace-normal"
          >
            <b>{t('report.matrix.pl_head', { type: type.shortName, cp: cp.name })}</b>
            <div className="mt-0.5 mb-1.5 text-faint">
              {t('report.matrix.pl_count', { n: rows.length })}
            </div>
            {rows.map((x) => {
              const r = x.report;
              const body = (
                <>
                  <span className="min-w-0 grow">
                    <span className="block">
                      {x.area}
                      {x.name ? ` · ${x.name}` : ''}
                      {x.placeId ? null : (
                        <>
                          {' '}
                          <Tag>{t('cp.pl.main')}</Tag>
                        </>
                      )}
                    </span>
                    <span className="block text-faint">
                      {r ? (
                        <>
                          {t('report.matrix.pl_due', {
                            period: r.period,
                            due: formatDateRu(r.due),
                          })}
                          {r.overdue ? (
                            <>
                              {' · '}
                              <span className="text-danger">{t('report.matrix.pl_overdue')}</span>
                            </>
                          ) : null}
                        </>
                      ) : (
                        t('report.matrix.pl_none')
                      )}
                    </span>
                  </span>
                  {r ? <StatusPill {...statusPillView(t, 'report', r.status)} size="sm" /> : null}
                </>
              );
              const cls = 'flex w-full items-center gap-2.5 border-t border-line py-1.5 text-left';
              return r ? (
                <button
                  key={x.placeId ?? 'main'}
                  type="button"
                  data-matrix-place-row={x.placeId ?? 'main'}
                  className={`${cls} cursor-pointer hover:bg-row-hover`}
                  onClick={() => {
                    setAnchor(null);
                    onOpen(r.id);
                  }}
                >
                  {body}
                </button>
              ) : (
                <div
                  key={x.placeId ?? 'main'}
                  data-matrix-place-row={x.placeId ?? 'main'}
                  className={cls}
                >
                  {body}
                </div>
              );
            })}
          </div>
        </FloatingPanel>
      ) : null}
    </>
  );
}

/** Худший отчёт строк (прототип `MX_PL_RANK`): просрочен, «Требует исправления», «К сдаче», «В работе», «Сдан». */
function matrixWorst(rows: readonly ReportMatrixPlace[]) {
  const rank = (r: ReportMatrixPlace['report']) =>
    !r
      ? 0
      : r.overdue
        ? 5
        : r.status === 'needs_fix'
          ? 4
          : r.status === 'todo'
            ? 3
            : r.status === 'in_progress'
              ? 2
              : 1;
  let worst: ReportMatrixPlace['report'] = null;
  for (const x of rows) if (rank(x.report) > rank(worst)) worst = x.report;
  return worst;
}
