'use client';

import {
  DASH_AGGS,
  DASH_MODES,
  DASH_SLICER_STYLES,
  dashFieldCols,
  dashIsMeasure,
  dashIsTime,
  dashValuesMax,
  type DashAgg,
  type DashCol,
  type DashIndex,
  type DashItem,
  type DashKind,
  type Translate,
} from '@buhuchet/domain';
import { Icon, iconButtonClass, inputClass, type IconName } from '@buhuchet/ui';
import { useState, type DragEvent, type ReactNode } from 'react';
import {
  DD_KIND_LIST,
  ddAddRow,
  ddAddValue,
  ddDropField,
  ddHasSortWell,
  ddRemoveRow,
  ddRemoveValue,
  ddSetRow,
  ddSetRule,
  ddSetTitle,
  ddSetValueAgg,
  ddSetValueField,
  ddSetWell,
  type DdWell,
  type DdWellKey,
} from './dash-edit';
import { ddTitle, ddValueName } from './dash-model';

/*
 * Боковая панель режима «Изменить» (доработки 11.12.2026: дашборды, блок 2, пункты 2–3; блок 3, пункт 1;
 * этап 2; прототип v207 `ddSide`, `ddWells`, `ondrop`): «Элементы» — виды по группам, «Поля · <вид>» —
 * корзины выбранного элемента («Ось», «Значения», «Легенда», «Строки»…), «Поля шаблона» — поля, которые
 * перетаскивают в корзину. Над панелью «Фильтры» — та же, что у просмотра.
 */

const FIELD_MIME = 'text/dd-field';
const SERIES_WELLS: ReadonlySet<DashKind> = new Set(['col', 'bar', 'line', 'area']);
const NUMBER_KINDS: ReadonlySet<DashKind> = new Set(['card', 'multi', 'kpi']);

function fieldIcon(c: DashCol): IconName {
  if (dashIsMeasure(c)) return 'coins';
  if (dashIsTime(c)) return 'calendar';
  return 'tag';
}

function Fld({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="dd-fld">
      <span className="dd-fld-l">{label}</span>
      {children}
      {hint ? <span className="dd-hint">{hint}</span> : null}
    </label>
  );
}

/** Корзина: сюда бросают поле из «Поля шаблона» (подсветка — пока поле над ней). */
function Well({
  well,
  label,
  onDrop,
  children,
}: {
  well: DdWell;
  label: string;
  onDrop: (well: DdWell, field: string) => void;
  children: ReactNode;
}) {
  const [over, setOver] = useState(false);
  const accepts = (e: DragEvent) => e.dataTransfer.types.includes(FIELD_MIME);
  return (
    <div
      className={`dd-fld dd-well${over ? ' over' : ''}`}
      data-ddw={well}
      onDragOver={(e) => {
        if (!accepts(e)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const f = e.dataTransfer.getData(FIELD_MIME);
        if (!f) return;
        e.preventDefault();
        onDrop(well, f);
      }}
    >
      <span className="dd-fld-l">{label}</span>
      {children}
    </div>
  );
}

function FieldSelect({
  t,
  cols,
  value,
  none,
  label,
  data,
  onChange,
}: {
  t: Translate;
  cols: readonly DashCol[];
  value: string | null | undefined;
  /** Подпись пустого выбора («Нет»); без неё пустого выбора нет. */
  none?: string;
  label: string;
  data: string;
  onChange: (v: string) => void;
}) {
  return (
    <select
      className={inputClass()}
      aria-label={label}
      data-dds={data}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value)}
    >
      {none !== undefined || !value ? <option value="">{none ?? t('dm.de.w.none')}</option> : null}
      {value && !cols.some((c) => c.code === value) ? <option value={value}>{value}</option> : null}
      {cols.map((c) => (
        <option key={c.code} value={c.code}>
          {c.name}
        </option>
      ))}
    </select>
  );
}

function Wells({
  t,
  idx,
  item,
  onItem,
  onWarn,
}: {
  t: Translate;
  idx: DashIndex;
  item: DashItem;
  onItem: (it: DashItem) => void;
  onWarn: (text: string) => void;
}) {
  const fields = dashFieldCols(idx.cols);
  const dims = fields.filter((c) => !dashIsMeasure(c));
  const k = item.k;
  const set = (key: DdWellKey, v: string) => onItem(ddSetWell(idx, item, key, v));
  const drop = (well: DdWell, f: string) => {
    const r = ddDropField(idx, item, well, f);
    if (r === 'measure') {
      onWarn(
        t('dm.de.axis_measure', { well: t(well === 'lg' ? 'dm.de.w.legend' : 'dm.de.w.axis') }),
      );
      return;
    }
    onItem(r);
  };
  const values = (label: string) => {
    const vs = item.v ?? [];
    const max = dashValuesMax(item);
    return (
      <Well well="v" label={label} onDrop={drop}>
        {vs.map((x, i) => (
          <div key={`v${i}`} className="dd-vr" data-ddv={i}>
            <select
              className={inputClass()}
              aria-label={t('dm.de.w.value')}
              data-ddvf={i}
              value={x.f}
              onChange={(e) => onItem(ddSetValueField(idx, item, i, e.target.value))}
            >
              {x.a === 'count' ? <option value="">{t('dm.de.w.count')}</option> : null}
              {fields.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              className={inputClass()}
              aria-label={t('dm.de.w.value')}
              data-ddva={i}
              value={x.a}
              onChange={(e) => {
                const r = ddSetValueAgg(idx, item, i, e.target.value as DashAgg);
                if (r.measureOnly) onWarn(t('dm.de.measure_only'));
                onItem(r.item);
              }}
            >
              {DASH_AGGS.map((a) => (
                <option key={a} value={a}>
                  {t(`dm.dd.agg.${a}`)}
                </option>
              ))}
            </select>
            {vs.length > 1 ? (
              <button
                type="button"
                className={iconButtonClass('sm')}
                aria-label={t('dm.de.w.value_remove')}
                title={t('dm.de.w.value_remove')}
                data-ddvx={i}
                onClick={() => onItem(ddRemoveValue(item, i))}
              >
                <Icon name="x" size="sm" />
              </button>
            ) : null}
          </div>
        ))}
        {vs.length < max ? (
          <button
            type="button"
            className="dd-lnk"
            data-ddva-add=""
            onClick={() => onItem(ddAddValue(idx, item))}
          >
            <Icon name="plus" size="sm" />
            {t('dm.de.w.value_add')}
          </button>
        ) : null}
      </Well>
    );
  };

  const out: ReactNode[] = [
    <Fld key="ttl" label={t('dm.de.w.title')}>
      <input
        // Новый элемент — новое поле: черновик заголовка не переходит на другой элемент.
        key={item.id}
        className={inputClass()}
        data-ddt=""
        defaultValue={item.ttl ?? ''}
        placeholder={ddTitle(t, idx, { ...item, ttl: '' })}
        onBlur={(e) => {
          if ((item.ttl ?? '') !== e.target.value.trim()) onItem(ddSetTitle(item, e.target.value));
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
    </Fld>,
  ];
  if (k === 'sl') {
    out.push(
      <Well key="f" well="f" label={t('dm.de.w.field')} onDrop={drop}>
        <FieldSelect
          t={t}
          cols={fields}
          value={item.f}
          label={t('dm.de.w.field')}
          data="f"
          onChange={(v) => set('f', v)}
        />
      </Well>,
      <Fld key="st" label={t('dm.de.w.sl_style')}>
        <select
          className={inputClass()}
          data-dds="st"
          value={item.st ?? 'list'}
          onChange={(e) => set('st', e.target.value)}
        >
          {DASH_SLICER_STYLES.map((s) => (
            <option key={s} value={s}>
              {t(`dm.de.sl.${s}`)}
            </option>
          ))}
        </select>
      </Fld>,
    );
  } else if (k === 'table') {
    const rows = item.rows ?? [];
    out.push(
      <Well key="rows" well="rows" label={t('dm.de.w.rows')} onDrop={drop}>
        {rows.map((f, i) => (
          <div key={`r${i}`} className="dd-vr">
            <select
              className={inputClass()}
              aria-label={t('dm.de.w.rows')}
              data-ddr={i}
              value={f}
              onChange={(e) => onItem(ddSetRow(item, i, e.target.value))}
            >
              {fields.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className={iconButtonClass('sm')}
              aria-label={t('dm.de.w.row_remove')}
              title={t('dm.de.w.row_remove')}
              data-ddrx={i}
              onClick={() => onItem(ddRemoveRow(item, i))}
            >
              <Icon name="x" size="sm" />
            </button>
          </div>
        ))}
        <button
          type="button"
          className="dd-lnk"
          data-ddr-add=""
          onClick={() => onItem(ddAddRow(idx, item))}
        >
          <Icon name="plus" size="sm" />
          {t('dm.de.w.row_add')}
        </button>
      </Well>,
      values(t('dm.de.w.values')),
      <Fld key="rule" label={t('dm.de.w.rule')} hint={t('dm.de.w.rule_hint')}>
        <span className="dd-vr">
          <select
            className={inputClass()}
            aria-label={t('dm.de.w.rule')}
            data-ddrule="v"
            value={item.rule && item.rule.gt !== null ? String(item.rule.v) : ''}
            onChange={(e) => onItem(ddSetRule(item, 'v', e.target.value))}
          >
            <option value="">{t('dm.de.w.none')}</option>
            {(item.v ?? []).map((x, i) => (
              <option key={`rv${i}`} value={String(i)}>
                {ddValueName(t, idx, x)}
              </option>
            ))}
          </select>
          <input
            type="number"
            className={inputClass()}
            aria-label={t('dm.de.w.rule_gt')}
            data-ddrule="gt"
            placeholder={t('dm.de.w.rule_gt')}
            value={item.rule?.gt ?? ''}
            onChange={(e) => onItem(ddSetRule(item, 'gt', e.target.value))}
          />
        </span>
      </Fld>,
    );
  } else if (k === 'matrix') {
    out.push(
      <Well key="ax" well="ax" label={t('dm.de.w.rows')} onDrop={drop}>
        <FieldSelect
          t={t}
          cols={dims}
          value={item.ax}
          label={t('dm.de.w.rows')}
          data="ax"
          onChange={(v) => set('ax', v)}
        />
      </Well>,
      <Well key="ax2" well="ax2" label={t('dm.de.w.mx_rows2')} onDrop={drop}>
        <FieldSelect
          t={t}
          cols={dims}
          value={item.ax2}
          none={t('dm.de.w.none')}
          label={t('dm.de.w.mx_rows2')}
          data="ax2"
          onChange={(v) => set('ax2', v)}
        />
      </Well>,
      <Well key="lg" well="lg" label={t('dm.de.w.mx_cols')} onDrop={drop}>
        <FieldSelect
          t={t}
          cols={dims}
          value={item.lg}
          none={t('dm.de.w.none')}
          label={t('dm.de.w.mx_cols')}
          data="lg"
          onChange={(v) => set('lg', v)}
        />
      </Well>,
      values(t('dm.de.w.value')),
    );
  } else if (NUMBER_KINDS.has(k)) {
    out.push(values(t(k === 'kpi' ? 'dm.de.w.kpi' : 'dm.de.w.values')));
    if (k === 'kpi') {
      out.push(
        <Fld key="goal" label={t('dm.de.w.goal')} hint={t('dm.de.w.goal_hint')}>
          <input
            type="number"
            className={inputClass()}
            data-dds="goal"
            value={item.goal ?? ''}
            onChange={(e) => set('goal', e.target.value)}
          />
        </Fld>,
      );
    }
  } else {
    const axis = t(k === 'scatter' ? 'dm.de.w.points' : 'dm.de.w.axis');
    out.push(
      <Well key="ax" well="ax" label={axis} onDrop={drop}>
        <FieldSelect
          t={t}
          cols={dims}
          value={item.ax}
          none={t('dm.de.w.none')}
          label={axis}
          data="ax"
          onChange={(v) => set('ax', v)}
        />
      </Well>,
      values(
        t(k === 'scatter' ? 'dm.de.w.xy' : k === 'combo' ? 'dm.de.w.combo' : 'dm.de.w.values'),
      ),
    );
    if (SERIES_WELLS.has(k)) {
      out.push(
        <Well key="lg" well="lg" label={t('dm.de.w.legend')} onDrop={drop}>
          <FieldSelect
            t={t}
            cols={dims}
            value={item.lg}
            none={t('dm.de.w.none')}
            label={t('dm.de.w.legend')}
            data="lg"
            onChange={(v) => set('lg', v)}
          />
        </Well>,
      );
    }
    if (k === 'col' || k === 'bar') {
      out.push(
        <Fld key="mode" label={t('dm.de.w.mode')}>
          <select
            className={inputClass()}
            data-dds="mode"
            value={item.mode ?? ''}
            onChange={(e) => set('mode', e.target.value)}
          >
            {DASH_MODES.map((m) => (
              <option key={m || 'plain'} value={m}>
                {t(`dm.de.mode.${m || 'plain'}`)}
              </option>
            ))}
          </select>
        </Fld>,
      );
    }
  }
  if (ddHasSortWell(item)) {
    out.push(
      <Fld key="sort" label={t('dm.de.w.sort')}>
        <select
          className={inputClass()}
          data-dds="sort"
          value={item.sort ?? ''}
          onChange={(e) => set('sort', e.target.value)}
        >
          <option value="">{t('dm.de.w.sort_def')}</option>
          <option value="vd">{t('dm.dd.m.vd')}</option>
          <option value="va">{t('dm.dd.m.va')}</option>
          <option value="n">{t('dm.dd.m.n')}</option>
        </select>
      </Fld>,
    );
  }
  return (
    <div className="dd-sec dd-wells" data-dd-wells={item.id}>
      <h3>
        <Icon name="columns" size="sm" />
        {t('dm.de.fields_of', { kind: t(`dm.dd.kind.${k}`) })}
      </h3>
      {out}
      <span className="dd-hint">{t('dm.de.drop_hint')}</span>
    </div>
  );
}

export function DesignSide({
  t,
  idx,
  cur,
  onKind,
  onItem,
  onWarn,
}: {
  t: Translate;
  idx: DashIndex;
  /** Выбранный на холсте элемент; null — ничего не выбрано. */
  cur: DashItem | null;
  onKind: (k: DashKind) => void;
  onItem: (it: DashItem) => void;
  onWarn: (text: string) => void;
}) {
  const fields = dashFieldCols(idx.cols);
  return (
    <>
      <div className="dd-sec" data-dd-kinds="">
        <h3>
          <Icon name="layers" size="sm" />
          {t('dm.de.kinds')}
        </h3>
        <div className="dd-kinds">
          {DD_KIND_LIST.map(({ k, group, icon }) => {
            const name = t(`dm.dd.kind.${k}`);
            return (
              <button
                key={k}
                type="button"
                className={`dd-kb${cur?.k === k ? ' on' : ''}`}
                data-ddk={k}
                title={`${t(`dm.de.group.${group}`)}: ${name}`}
                aria-pressed={cur?.k === k}
                onClick={() => onKind(k)}
              >
                <Icon name={icon as IconName} size="sm" />
                <span>{name}</span>
              </button>
            );
          })}
        </div>
        <span className="dd-hint">{t(cur ? 'dm.de.kinds_cur' : 'dm.de.kinds_new')}</span>
      </div>
      {cur ? (
        <Wells key={cur.id} t={t} idx={idx} item={cur} onItem={onItem} onWarn={onWarn} />
      ) : (
        <div className="dd-sec">
          <h3>
            <Icon name="columns" size="sm" />
            {t('dm.de.fields')}
          </h3>
          <span className="dd-hint">{t('dm.de.fields_pick')}</span>
        </div>
      )}
      <div className="dd-sec">
        <h3>
          <Icon name="list" size="sm" />
          {t('dm.de.tpl_fields')}
        </h3>
        <div className="dd-chips">
          {fields.map((c) => (
            <span
              key={c.code}
              className="dd-chip dd-fc"
              draggable
              data-ddfc={c.code}
              title={t('dm.de.chip_title')}
              onDragStart={(e) => {
                e.dataTransfer.setData(FIELD_MIME, c.code);
                e.dataTransfer.effectAllowed = 'copy';
              }}
            >
              <Icon name={fieldIcon(c)} size="sm" />
              {c.name}
            </span>
          ))}
        </div>
      </div>
    </>
  );
}
