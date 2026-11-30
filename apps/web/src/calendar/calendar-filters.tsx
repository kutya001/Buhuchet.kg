'use client';

import {
  CAL_GENERAL,
  CAL_PLACE_KINDS,
  calDefaultFilters,
  type CalFilters,
  type CalWho,
} from '@buhuchet/domain';
import { buttonClass, CHECKBOX_CLASS, inputClass } from '@buhuchet/ui';
import { useId, type ReactNode } from 'react';
import { useT } from '../l10n/provider';
import { CAL_KIND_COLOR } from './calendar-model';
import { Dot } from './calendar-parts';
import type { CalendarApi } from './use-calendar';

const HEAD = 'text-[11px] font-bold tracking-[0.07em] text-faint uppercase';

function Select({
  label,
  value,
  options,
  onChange,
  name,
}: {
  label: string;
  value: string;
  options: readonly { id: string; name: string }[];
  onChange: (v: string) => void;
  name: string;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-[12.5px] text-muted">
        {label}
      </label>
      <select
        id={id}
        data-cal-f={name}
        className={inputClass()}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </div>
  );
}

function Check({
  checked,
  onChange,
  children,
  name,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  children: ReactNode;
  name: string;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 py-[3px] text-[13px]">
      <input
        type="checkbox"
        data-cal-f={name}
        className={CHECKBOX_CLASS}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {children}
    </label>
  );
}

/**
 * «Фильтры» календаря (прототип `calFilterPop`): виды событий, «Чьё» и сотрудник — у тех, кто видит
 * чужое (в «Задачах» «Чьё» есть всегда), контрагент («Общие задачи», где есть задачи), вид отчёта,
 * категория задачи, «Только просроченное». Каждое изменение сразу меняет календарь.
 */
export function CalendarFilters({ cal, close }: { cal: CalendarApi; close: () => void }) {
  const t = useT();
  const { st, data, place } = cal;
  if (!st || !data) return null;
  const f = st.f;
  const kinds = CAL_PLACE_KINDS[place];
  const reps = kinds.includes('due');
  const tsk = kinds.includes('task') && data.tasksOn;
  const set = (patch: Partial<CalFilters>) =>
    cal.update((s) => ({ ...s, f: { ...s.f, ...patch } }));
  const any = { id: '', name: t('cal.f.any') };
  const whoOpts: { id: CalWho; name: string }[] =
    place === 'task'
      ? [
          { id: 'all', name: t(data.seeOthers ? 'cal.f.who.task_all' : 'cal.f.who.task_own') },
          { id: 'mine', name: t('cal.f.who.task_mine') },
          ...(data.taskCreate ? [{ id: 'byme' as const, name: t('cal.f.who.byme') }] : []),
        ]
      : [
          { id: 'all', name: t('cal.f.who.all') },
          { id: 'mine', name: t('cal.f.who.mine') },
        ];
  return (
    <div data-cal-filters-pop="" className="flex max-w-[320px] min-w-[270px] flex-col gap-2">
      <div className={HEAD}>{t('cal.f.kinds')}</div>
      <div className="flex flex-col">
        {kinds.map((k) => (
          <Check
            key={k}
            name={`kind-${k}`}
            checked={f.kinds.includes(k)}
            onChange={(on) =>
              set({ kinds: kinds.filter((x) => (x === k ? on : f.kinds.includes(x))) })
            }
          >
            <Dot color={CAL_KIND_COLOR[k]} />
            {t(`cal.kind.${k}`)}
            {k === 'fc' ? <span className="text-faint">{t('cal.kind.fc_pale')}</span> : null}
          </Check>
        ))}
      </div>
      {data.seeOthers || place === 'task' ? (
        <Select
          name="who"
          label={t('cal.f.who')}
          value={f.who}
          options={whoOpts}
          onChange={(v) => set({ who: v as CalWho })}
        />
      ) : null}
      {data.seeOthers ? (
        <Select
          name="emp"
          label={t(place === 'task' ? 'cal.f.exec' : 'cal.f.emp')}
          value={f.emp ?? ''}
          options={[any, ...data.options.employees]}
          onChange={(v) => set({ emp: v || null })}
        />
      ) : null}
      <Select
        name="cp"
        label={t('cal.f.cp')}
        value={f.cp ?? ''}
        options={[
          any,
          ...(tsk ? [{ id: CAL_GENERAL, name: t('cal.general') }] : []),
          ...data.options.contractors,
        ]}
        onChange={(v) => set({ cp: v || null })}
      />
      {reps ? (
        <Select
          name="rt"
          label={t('cal.f.rt')}
          value={f.rt ?? ''}
          options={[any, ...data.options.reportTypes]}
          onChange={(v) => set({ rt: v || null })}
        />
      ) : null}
      {tsk && data.options.categories.length ? (
        <Select
          name="cat"
          label={t('cal.f.cat')}
          value={f.cat ?? ''}
          options={[any, ...data.options.categories]}
          onChange={(v) => set({ cat: v || null })}
        />
      ) : null}
      <Check name="over" checked={f.over} onChange={(over) => set({ over })}>
        {t('cal.f.over')}
      </Check>
      <div className="mt-1.5 flex justify-between gap-2">
        <button
          type="button"
          data-cal-f-reset=""
          className={buttonClass('ghost', 'sm')}
          onClick={() => {
            cal.update((s) => ({ ...s, f: calDefaultFilters(place) }));
            close();
          }}
        >
          {t('cal.f.reset')}
        </button>
        <button type="button" data-cal-f-ok="" className={buttonClass('cta', 'sm')} onClick={close}>
          {t('cal.f.ok')}
        </button>
      </div>
    </div>
  );
}
