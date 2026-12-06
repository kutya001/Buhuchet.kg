'use client';

import {
  monthOverviewTone,
  type MonthOverviewCell,
  type MonthOverviewTone,
  type MonthPlanQuick,
} from '@buhuchet/domain';
import { Icon, PHONE_QUERY, useMediaQuery } from '@buhuchet/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../l10n/provider';
import {
  monthTitle,
  overviewCellTip,
  overviewMonthLabel,
  overviewOpenCookie,
  parseOverviewOpen,
} from './report-months-model';
import { reportMonthOverviewQuery } from './reports-data';

const TONE: Record<MonthOverviewTone, string> = {
  ok: 'bg-ok-bg text-ok',
  open: 'bg-info-bg text-info',
  late: 'bg-danger-bg text-danger',
};

const FIRST =
  'sticky left-0 z-[1] w-[120px] overflow-hidden border-b border-line bg-raised text-left text-[12.5px] text-ellipsis whitespace-nowrap text-ink max-md:w-[86px]';
// Линии между строками — как у `.mini td` прототипа (аудит 06.12, Н-101).
const CELL = 'border-b border-line px-1 py-[3px] text-center';
const SIDE = 'border-l border-line';
/** Строка под курсором (только где есть наведение): своим цветом поверх выделения месяца и вида. */
const ROW = 'group/ovr';
const ROW_HOVER = 'group-hover/ovr:bg-row-hover';
/** Закреплённый первый столбец непрозрачен: цвет строки ложится поверх его фона картинкой. */
const FIRST_HOVER =
  'group-hover/ovr:bg-[image:linear-gradient(var(--bu-row-hover),var(--bu-row-hover))]';
const FIRST_ON = 'bg-[image:linear-gradient(var(--bu-sel),var(--bu-sel))] font-[650]';
const HOVER_QUERY = '(hover: hover)';

/**
 * Обзор «Какие отчёты в каком месяце» над списком месяца вкладки «По месяцам» (доработки 29.11.2026,
 * «Отчеты для сдачи», п. 3; прототип v176 `rmOvHtml`, `rmOvBind`): строки — виды отчётов, столбцы — 12
 * месяцев, внизу «Всего»; в клетке — «закрыто / всего» с цветом. Нажатие на месяц — список этого
 * месяца, на клетку — тот же месяц с фильтром по виду. Числа считает сервер в области сотрудника.
 * Свёрнут или раскрыт — cookie устройства; без выбора на ПК раскрыт, на телефоне свёрнут.
 * С прототипа v187 (доработки 03.12.2026, обзор): на ПК подсвечены строка и столбец месяца под
 * курсором, название вида — кнопка отбора списка месяца по этому виду (`rmTypeF`, `rmOvBind`).
 */
export function ReportMonthOverview({
  month,
  quick,
  typeOn,
  onPick,
  onType,
}: {
  month: string;
  quick: MonthPlanQuick;
  /** Вид, по которому сейчас отобран список месяца (`overviewTypeOf`): его строка выделена. */
  typeOn: string | null;
  /** Выбран месяц, а у клетки вида — ещё и краткое название вида для фильтра списка. */
  onPick: (month: string, type?: string) => void;
  /** Нажато название вида: месяц не меняется, отбор списка — по этому виду или снимается. */
  onType: (type: string) => void;
}) {
  const t = useT();
  const phone = useMediaQuery(PHONE_QUERY);
  const hover = useMediaQuery(HOVER_QUERY);
  // Столбец месяца под курсором (прототип: класс `.ch` у клеток столбца); -1 — нет.
  const [col, setCol] = useState(-1);
  const [chosen, setChosen] = useState<boolean | null>(() =>
    typeof document === 'undefined' ? null : parseOverviewOpen(document.cookie),
  );
  const open = chosen ?? !phone;
  const query = useQuery({
    ...reportMonthOverviewQuery(month, quick),
    placeholderData: keepPreviousData,
  });
  const data = query.data;
  const wrap = useRef<HTMLDivElement>(null);

  // Выбранный месяц — в поле зрения, если таблица шире экрана (прототип `fit`).
  useEffect(() => {
    const w = wrap.current;
    if (!open || !w || w.scrollWidth <= w.clientWidth) return;
    const sel = w.querySelector<HTMLElement>('thead th[data-sel]');
    const first = w.querySelector<HTMLElement>('thead th');
    if (sel && first)
      w.scrollLeft = Math.max(0, sel.offsetLeft - first.offsetWidth - sel.offsetWidth * 2);
  }, [open, month, data]);

  if (!data || !data.rows.length) return null;

  const toggle = (next: boolean) => {
    document.cookie = overviewOpenCookie(next, window.location.protocol === 'https:');
    setChosen(next);
  };

  // Фон клетки: выбранный месяц и строка отобранного вида — `bg-sel`, столбец под курсором — только
  // поверх обычной клетки (как `.ch` прототипа), строка под курсором — поверх всего (`ROW_HOVER`).
  const tint = (i: number, sel: boolean, on: boolean) =>
    sel || on ? 'bg-sel' : hover && i > 0 && i === col ? 'bg-row-hover' : '';

  const cell = (c: MonthOverviewCell | null, m: string, i: number, short?: string, on = false) => {
    const sel = m === month;
    const cls = `${CELL} ${i ? SIDE : ''} ${tint(i, sel, on)} ${ROW_HOVER}`;
    if (!c)
      return (
        <td key={m} className={cls}>
          <span className="text-faint">·</span>
        </td>
      );
    const tone = monthOverviewTone(c);
    return (
      <td key={m} className={cls}>
        <button
          type="button"
          data-ov-cell={m}
          {...(short ? { 'data-ov-type': short } : {})}
          data-tone={tone}
          title={overviewCellTip(t, m, c, short)}
          onClick={() => onPick(m, short)}
          className={`inline-flex min-w-[44px] cursor-pointer items-center justify-center gap-0.5 rounded-[6px] px-1.5 py-px text-[12px] leading-5 font-[650] tabular-nums hover:shadow-[inset_0_0_0_1px_currentColor] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${TONE[tone]}`}
        >
          {tone === 'ok' ? <Icon name="check" size="sm" /> : null}
          {c.done === c.n ? c.n : `${c.done}/${c.n}`}
        </button>
      </td>
    );
  };

  return (
    <details
      className="rounded-xl border border-line bg-raised px-3.5 pt-2.5 pb-3 max-md:px-2.5 max-md:pt-2 max-md:pb-2.5"
      data-months-overview=""
      open={open}
      onToggle={(e) => {
        const next = e.currentTarget.open;
        if (next !== open) toggle(next);
      }}
    >
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1.5 text-[14px] [&::-webkit-details-marker]:hidden">
        <span
          aria-hidden
          className={`mx-0.5 size-[7px] border-r-2 border-b-2 border-muted transition-transform ${open ? 'rotate-45' : '-rotate-45'}`}
        />
        <b>{t('report.months.ov.title')}</b>
        <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted max-md:hidden">
          {t('report.months.ov.legend')}
          {(['ok', 'open', 'late'] as const).map((k) => (
            <span
              key={k}
              className={`inline-flex items-center gap-[3px] rounded-[6px] px-1.5 text-[11.5px] leading-[18px] ${TONE[k]}`}
            >
              {k === 'ok' ? <Icon name="check" size="sm" /> : null}
              {t(`report.months.ov.${k}`)}
            </span>
          ))}
        </span>
      </summary>
      <div ref={wrap} className="mt-2 overflow-x-auto">
        <table
          className="w-full min-w-[820px] table-fixed border-collapse max-md:min-w-[700px]"
          onMouseOver={
            hover
              ? (e) => {
                  const c = (e.target as Element).closest('td, th');
                  setCol(c instanceof HTMLTableCellElement && c.cellIndex > 0 ? c.cellIndex : -1);
                }
              : undefined
          }
          onMouseLeave={hover ? () => setCol(-1) : undefined}
        >
          <thead>
            <tr>
              <th className={`${FIRST} px-1 py-[3px] text-[11.5px]`}>
                {t('report.months.ov.type')}
              </th>
              {data.months.map((m, i) => {
                const now = m === data.now;
                const title = monthTitle(t, m);
                return (
                  <th
                    key={m}
                    {...(m === month ? { 'data-sel': '' } : {})}
                    {...(hover && i + 1 === col ? { 'data-col': '' } : {})}
                    className={`${CELL} ${SIDE} text-[11.5px] whitespace-nowrap ${tint(i + 1, m === month, false)}`}
                  >
                    <button
                      type="button"
                      data-ov-month={m}
                      title={now ? t('report.months.ov.now', { title }) : title}
                      onClick={() => onPick(m)}
                      className={`cursor-pointer font-semibold focus-visible:outline-2 focus-visible:outline-accent ${now || m === month ? 'text-ink' : 'text-muted'}`}
                    >
                      {overviewMonthLabel(t, m)}
                      {now ? <span className="text-info"> •</span> : null}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => {
              const on = typeOn === r.short;
              return (
                <tr
                  key={r.code}
                  data-ov-row={r.code}
                  {...(on ? { 'data-on': '' } : {})}
                  className={ROW}
                >
                  <th className={`${FIRST} px-1 py-[3px] ${on ? FIRST_ON : ''} ${FIRST_HOVER}`}>
                    <button
                      type="button"
                      data-ov-type-pick={r.short}
                      aria-pressed={on}
                      title={t(on ? 'report.months.ov.type_all' : 'report.months.ov.type_only', {
                        name: r.name,
                      })}
                      onClick={() => onType(r.short)}
                      className="block w-full cursor-pointer overflow-hidden rounded-[6px] text-left text-ellipsis whitespace-nowrap hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                    >
                      {r.short}
                    </button>
                  </th>
                  {r.cells.map((c, i) => cell(c, data.months[i]!, i + 1, r.short, on))}
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className={`border-t border-line-strong [&>*]:border-b-0 ${ROW}`} data-ov-total="">
              <th className={`${FIRST} px-1 py-[3px] ${FIRST_HOVER}`}>
                {t('report.months.ov.total')}
              </th>
              {data.total.map((c, i) => cell(c, data.months[i]!, i + 1))}
            </tr>
          </tfoot>
        </table>
      </div>
    </details>
  );
}
