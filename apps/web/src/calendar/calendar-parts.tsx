'use client';

import type { CalChip, CalCounts } from '@buhuchet/domain';
import { Icon, Pill } from '@buhuchet/ui';
import type { Translate } from '../l10n/translate';
import {
  CAL_KIND_COLOR,
  CAL_KIND_ICON,
  CHIP_BORDER,
  DOT_CLASS,
  PILL_TONE,
  countColor,
  countKind,
  countList,
  countText,
  countTotal,
  type CalLookups,
} from './calendar-model';

/*
 * Кусочки сетки календаря (прототип `calPills`, `calChip`): числа клетки пилюлями или точками, строка дня
 * недели и списка.
 */

/** Точка цвета вида (`.cdot`). */
export const Dot = ({ color }: { color: keyof typeof DOT_CLASS }) => (
  <i aria-hidden className={`inline-block h-2 w-2 flex-none rounded-full ${DOT_CLASS[color]}`} />
);

/** Числа клетки (прототип `calPills`): пилюли «3 к сдаче» или, в узкой клетке, точки и итог. */
export function CountPills({
  t,
  counts,
  compact,
}: {
  t: Translate;
  counts: CalCounts;
  compact: boolean;
}) {
  const list = countList(counts);
  if (compact) {
    const total = countTotal(counts);
    return (
      <>
        <span className="flex flex-wrap gap-[3px]">
          {list.map(({ key, n }) => (
            <span key={key} title={t('cal.dot', { kind: t(`cal.kind.${countKind(key)}`), n })}>
              <Dot color={countColor(key)} />
            </span>
          ))}
        </span>
        {total ? (
          <span className="text-[11px] font-[650] text-muted tabular-nums">{total}</span>
        ) : null}
      </>
    );
  }
  return list.map(({ key, n }) => {
    const kind = countKind(key);
    const pale = kind === 'fc' || kind === 'ser';
    return (
      <span
        key={key}
        data-cal-count={key}
        className={`max-w-full overflow-hidden text-ellipsis ${pale ? 'opacity-[.72]' : ''}`}
      >
        <Pill tone={PILL_TONE[countColor(key)]} size="sm" icon={CAL_KIND_ICON[kind]}>
          {countText(t, key, n)}
        </Pill>
      </span>
    );
  });
}

/** Строка дня в «Неделе» и «Списке» (прототип `calChip`): группа отчётов, задача или будущий повтор. */
export function ChipButton({
  t,
  chip,
  data,
  onDay,
  onTask,
  onSeries,
}: {
  t: Translate;
  chip: CalChip;
  data: CalLookups;
  onDay: () => void;
  onTask: (id: string) => void;
  onSeries: (id: string) => void;
}) {
  const color = chip.over ? 'red' : CAL_KIND_COLOR[chip.k];
  const base = `flex min-w-0 max-w-full cursor-pointer items-center gap-1 rounded-md border-l-[3px] bg-pane-alt px-1.5 py-0.5 text-left text-[11.5px] leading-[1.3] hover:bg-row-hover ${CHIP_BORDER[color]}`;
  const text = (s: string) => (
    <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">{s}</span>
  );
  if ('n' in chip) {
    const name = data.typeShort.get(chip.typeCode) ?? chip.typeCode;
    return (
      <button
        type="button"
        data-cal-chip={chip.k}
        className={`${base} ${chip.k === 'fc' ? 'opacity-[.72]' : ''}`}
        onClick={onDay}
      >
        <Icon name={CAL_KIND_ICON[chip.k]} size="sm" />
        {text(
          `${chip.k === 'fc' ? '≈ ' : ''}${t(chip.k === 'pay' ? 'cal.chip_pay' : 'cal.chip_n', { name, n: chip.n })}`,
        )}
      </button>
    );
  }
  if (chip.k === 'ser') {
    return (
      <button
        type="button"
        data-cal-chip="ser"
        className={`${base} opacity-[.72]`}
        title={t('cal.chip_ser')}
        onClick={() => onSeries(chip.id)}
      >
        <Icon name="repeat" size="sm" />
        {text(data.seriesTitle.get(chip.id) ?? '')}
      </button>
    );
  }
  const task = data.task.get(chip.id);
  return (
    <button
      type="button"
      data-cal-chip={chip.k}
      data-cal-task={chip.id}
      className={base}
      onClick={() => onTask(chip.id)}
    >
      <Icon name={chip.k === 'tdone' ? 'ok' : 'task'} size="sm" />
      {text(`${task?.series ? '↻ ' : ''}${task?.title ?? ''}`)}
    </button>
  );
}
