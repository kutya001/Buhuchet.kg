'use client';

import {
  dashFieldCols,
  dashIsMeasure,
  dashIsTime,
  dashPage,
  type Dash,
  type DashFilter,
  type DashFilterLevel,
  type DashFilterOp,
  type DashIndex,
  type DashItem,
  type DashRow,
  type DashSlicerValue,
  type DashView,
  type Translate,
} from '@buhuchet/domain';
import { buttonClass, Icon, iconButtonClass, inputClass } from '@buhuchet/ui';
import { useState } from 'react';
import { DashSlicer } from './dash-tables';
import {
  ddAddFilter,
  ddFilterInput,
  ddFilterOps,
  ddFilterText,
  ddFilterValues,
  ddLabel,
  ddRemoveFilter,
  ddTitle,
} from './dash-model';

/*
 * Панель «Фильтры и срезы» (доработки 11.12.2026, блок 1, пункт 9; прототип v207 `ddSide`, `ddFltForm`):
 * на узком месте и телефоне — срезы страницы; фильтры на выбранном элементе («Первые N» — только у
 * элемента), на странице и на всех страницах; у ссылки с контрагентом — строка «Контрагент: …, закреплён
 * ссылкой». Фильтры зрителя живут, пока открыт дашборд: опубликованный вид они не меняют.
 */

let FILTER_SEQ = 0;
const filterId = () => `f${Date.now().toString(36)}${(FILTER_SEQ++).toString(36)}`;

function AddFilter({
  t,
  idx,
  rows,
  level,
  view,
  cur,
  onAdd,
}: {
  t: Translate;
  idx: DashIndex;
  rows: readonly DashRow[];
  level: DashFilterLevel;
  view: DashView;
  cur: DashItem | null;
  onAdd: (dash: Dash) => void;
}) {
  const fields = dashFieldCols(idx.cols);
  const first = fields.find((c) => !dashIsMeasure(c) && !dashIsTime(c)) ?? fields[0];
  const [field, setField] = useState(first?.code ?? '');
  const col = idx.col(field);
  const ops = ddFilterOps(col, level === 'i');
  const [op, setOp] = useState<DashFilterOp>(ops[0] ?? 'in');
  const realOp = ops.includes(op) ? op : (ops[0] ?? 'in');
  const values = col && realOp === 'in' ? ddFilterValues(idx, rows, col) : [];
  const [raw, setRaw] = useState(realOp === 'top' ? '10' : '');
  const [bad, setBad] = useState(false);
  const page = dashPage(view);
  const apply = () => {
    const choice = realOp === 'in' && raw === '' ? (values[0] ?? '') : raw;
    const v = ddFilterInput(realOp, col, choice);
    if (v === null) {
      setBad(true);
      return;
    }
    const f: DashFilter & { id: string } = {
      id: filterId(),
      lv: level,
      ...(level === 'p' ? { pg: page.id } : {}),
      ...(level === 'i' && cur ? { it: cur.id } : {}),
      f: realOp === 'top' ? null : field,
      op: realOp,
      v: realOp === 'in' ? [String(v)] : v,
    };
    onAdd(ddAddFilter(view.dash, f));
  };
  return (
    <div className="dd-fadd" data-ddff={level}>
      <select
        className={inputClass()}
        value={field}
        aria-label={t('dm.dd.side.field')}
        data-fff=""
        onChange={(e) => {
          setField(e.target.value);
          const next = ddFilterOps(idx.col(e.target.value), level === 'i');
          setOp(next[0] ?? 'in');
          setRaw('');
          setBad(false);
        }}
      >
        {fields.map((c) => (
          <option key={c.code} value={c.code}>
            {c.name}
          </option>
        ))}
      </select>
      <select
        className={inputClass()}
        value={realOp}
        aria-label={t('dm.dd.side.op')}
        data-ffo=""
        onChange={(e) => {
          const o = e.target.value as DashFilterOp;
          setOp(o);
          setRaw(o === 'top' ? '10' : '');
          setBad(false);
        }}
      >
        {ops.map((o) => (
          <option key={o} value={o}>
            {t(`dm.dd.op.${o}`)}
          </option>
        ))}
      </select>
      {realOp === 'in' ? (
        <select
          className={inputClass()}
          value={raw || values[0] || ''}
          aria-label={t('dm.dd.side.value')}
          data-ffv=""
          onChange={(e) => setRaw(e.target.value)}
        >
          {values.map((v) => (
            <option key={v} value={v}>
              {ddLabel(t, v, col)}
            </option>
          ))}
        </select>
      ) : (
        <input
          className={inputClass()}
          type={col && dashIsTime(col) && realOp !== 'top' ? 'date' : 'number'}
          min={realOp === 'top' ? 1 : undefined}
          value={raw}
          aria-label={t('dm.dd.side.value')}
          aria-invalid={bad || undefined}
          data-ffv=""
          onChange={(e) => {
            setRaw(e.target.value);
            setBad(false);
          }}
        />
      )}
      {bad ? <span className="dd-err">{t('dm.dd.side.need_value')}</span> : null}
      <button type="button" className={buttonClass('cta', 'sm')} data-ffok="" onClick={apply}>
        {t('dm.dd.side.apply')}
      </button>
    </div>
  );
}

function FilterGroup({
  t,
  idx,
  rows,
  level,
  title,
  view,
  cur,
  onDash,
}: {
  t: Translate;
  idx: DashIndex;
  rows: readonly DashRow[];
  level: DashFilterLevel;
  title: string;
  view: DashView;
  cur: DashItem | null;
  onDash: (dash: Dash) => void;
}) {
  const [adding, setAdding] = useState(false);
  const page = dashPage(view);
  const all = view.dash.flt ?? [];
  const mine = all
    .map((f, i) => ({ f, i }))
    .filter(
      ({ f }) =>
        f.lv === level &&
        (level !== 'p' || f.pg === page.id) &&
        (level !== 'i' || (cur !== null && f.it === cur.id)),
    );
  return (
    <div className="dd-fg" data-dd-fg={level}>
      <h4>{title}</h4>
      {mine.length ? (
        mine.map(({ f, i }) => (
          <div key={f.id ?? `n${i}`} className="dd-fr" data-dd-filter="">
            <span>{ddFilterText(t, idx, f)}</span>
            <button
              type="button"
              className={iconButtonClass('sm')}
              aria-label={t('dm.dd.side.remove')}
              title={t('dm.dd.side.remove')}
              data-ddfx=""
              onClick={() => onDash(ddRemoveFilter(view.dash, i))}
            >
              <Icon name="x" size="sm" />
            </button>
          </div>
        ))
      ) : (
        <span className="text-faint">{t('dm.dd.side.none')}</span>
      )}
      {adding ? (
        <AddFilter
          t={t}
          idx={idx}
          rows={rows}
          level={level}
          view={view}
          cur={cur}
          onAdd={(d) => {
            setAdding(false);
            onDash(d);
          }}
        />
      ) : (
        <button type="button" className="dd-lnk" data-ddfa={level} onClick={() => setAdding(true)}>
          <Icon name="plus" size="sm" />
          {t('dm.dd.side.add')}
        </button>
      )}
    </div>
  );
}

export function DashSide({
  t,
  idx,
  rows,
  view,
  cur,
  cpName,
  slicers,
  onDash,
  onSlicer,
  onClose,
}: {
  t: Translate;
  idx: DashIndex;
  rows: readonly DashRow[];
  view: DashView;
  cur: DashItem | null;
  /** Закреплённый ссылкой контрагент; null — нет. */
  cpName: string | null;
  /** Срезы страницы: в панели — на узком месте (на холсте они скрыты). */
  slicers: readonly DashItem[];
  onDash: (dash: Dash) => void;
  onSlicer: (id: string, v: DashSlicerValue) => void;
  onClose: () => void;
}) {
  return (
    <>
      <div className="dd-sideh">
        <b>{t('dm.dd.side.title')}</b>
        <button type="button" className={buttonClass('cta', 'sm')} onClick={onClose}>
          {t('dm.dd.side.done')}
        </button>
      </div>
      {slicers.length ? (
        <div className="dd-slm">
          <h4>{t('dm.dd.side.slicers')}</h4>
          {slicers.map((s) => (
            <div key={s.id} className="dd-fld">
              <span className="dd-fld-l">{ddTitle(t, idx, s)}</span>
              <DashSlicer
                t={t}
                idx={idx}
                item={s}
                allRows={rows}
                value={view.slicers[s.id]}
                onChange={(v) => onSlicer(s.id, v)}
              />
            </div>
          ))}
        </div>
      ) : null}
      <div className="dd-sec">
        <h3>
          <Icon name="filter" size="sm" />
          {t('dm.dd.side.filters')}
        </h3>
        {cpName !== null ? (
          <div className="dd-fr dd-fix" data-dd-cp-fixed="">
            <Icon name="lock" size="sm" />
            <span>
              {t('dm.dd.side.cp', { name: cpName })}
              <br />
              <span className="dd-hint">{t('dm.dd.side.cp_hint')}</span>
            </span>
          </div>
        ) : null}
        {cur && cur.k !== 'sl' ? (
          <FilterGroup
            key={`i${cur.id}`}
            t={t}
            idx={idx}
            rows={rows}
            level="i"
            title={t('dm.dd.side.item', { name: ddTitle(t, idx, cur) })}
            view={view}
            cur={cur}
            onDash={onDash}
          />
        ) : (
          <div className="dd-hint">{t('dm.dd.side.pick')}</div>
        )}
        <FilterGroup
          t={t}
          idx={idx}
          rows={rows}
          level="p"
          title={t('dm.dd.side.page')}
          view={view}
          cur={cur}
          onDash={onDash}
        />
        <FilterGroup
          t={t}
          idx={idx}
          rows={rows}
          level="d"
          title={t('dm.dd.side.all')}
          view={view}
          cur={cur}
          onDash={onDash}
        />
      </div>
    </>
  );
}
