'use client';

import {
  dashIsTime,
  type DashIndex,
  type DashItem,
  type DashRow,
  type DashSlicerValue,
  type DashView,
  type Translate,
} from '@buhuchet/domain';
import { CHECKBOX_CLASS, inputClass } from '@buhuchet/ui';
import { useEffect, useRef, useState } from 'react';
import { NoData } from './dash-charts';
import {
  DD_SLICER_LIST,
  DD_SLICER_TILES,
  DD_TABLE_ROWS,
  ddFormat,
  ddLabel,
  ddMatrixModel,
  ddSlicerKeys,
  ddTableModel,
  ddValueName,
  type DdTableSort,
} from './dash-model';

/*
 * Таблица, матрица и срезы дашборда (доработки 11.12.2026, блок 1, пункты 5, 6, 9; прототип v207
 * `ddTable`, `ddMatrix`, `ddSlHtml`). Строка таблицы и строка матрицы с одним полем несут ключ (`data-dk`)
 * — нажатие отбирает остальные элементы страницы; `data-drow` — двойное нажатие показывает строки шаблона.
 */

function selRow(view: DashView, item: DashItem, k: string): string | undefined {
  const s = view.sel;
  if (!s || s.it !== item.id) return undefined;
  return s.k === k ? 'dd-on' : 'dd-dim';
}

export function DashTable({
  t,
  idx,
  view,
  item,
  rows,
  sort,
  onSort,
  xls = false,
}: {
  t: Translate;
  idx: DashIndex;
  view: DashView;
  item: DashItem;
  rows: readonly DashRow[];
  sort: DdTableSort;
  onSort: (c: string) => void;
  /** У элемента есть «В Excel» (Витрина, Админка): подпись называет и его (прототип). */
  xls?: boolean;
}) {
  const m = ddTableModel(idx, view, item, rows, sort);
  if (!m.dims.length && !m.vals.length) return <NoData text={t('dm.dd.no_table')} />;
  const one = m.dims.length === 1;
  const rule = item.rule && item.rule.gt !== null && item.rule.gt !== undefined ? item.rule : null;
  const th = (c: string, label: string, num: boolean) => (
    <th
      key={c}
      className={num ? 'num' : undefined}
      title={t('dm.dd.sort')}
      aria-sort={m.sort.c === c ? (m.sort.d > 0 ? 'ascending' : 'descending') : undefined}
      onClick={() => onSort(c)}
      data-dts={c}
    >
      {label}
      {m.sort.c === c ? ` ${m.sort.d > 0 ? '▲' : '▼'}` : ''}
    </th>
  );
  return (
    <div className="dd-tw">
      <table className="dd-tbl" data-dd-table="">
        <thead>
          <tr>
            {m.dims.map((c, i) => th(`d${i}`, c.name, false))}
            {m.vals.map((x, j) => th(`v${j}`, ddValueName(t, idx, x), true))}
          </tr>
        </thead>
        <tbody>
          {m.rows.slice(0, DD_TABLE_ROWS).map((r) => (
            <tr
              key={r.k}
              className={one ? selRow(view, item, r.ks[0]!) : undefined}
              {...(one ? { 'data-dk': r.ks[0], 'data-di': item.id } : {})}
              data-drow={r.k}
            >
              {r.ks.map((k, i) => (
                <td key={`d${i}`}>
                  {ddLabel(t, k, m.dims[i]!, dashIsTime(m.dims[i]!) ? 'd' : null)}
                </td>
              ))}
              {r.v.map((v, j) => (
                <td
                  key={`v${j}`}
                  className={`num${rule && Number(rule.v) === j && v > Number(rule.gt) ? ' dd-bad' : ''}`}
                >
                  {ddFormat(t, v, m.types[j]!)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {m.vals.length ? (
          <tfoot>
            <tr>
              <td colSpan={Math.max(1, m.dims.length)}>
                <b>{t('dm.dd.total')}</b>
                {m.total > DD_TABLE_ROWS ? (
                  <span className="dd-hint">
                    {' '}
                    {t(xls ? 'dm.dd.tbl_more_xls' : 'dm.dd.tbl_more', {
                      shown: DD_TABLE_ROWS,
                      total: m.total,
                    })}
                  </span>
                ) : null}
              </td>
              {m.tot.map((v, j) => (
                <td key={`t${j}`} className="num">
                  <b>{ddFormat(t, v, m.types[j]!)}</b>
                </td>
              ))}
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}

export function DashMatrix({
  t,
  idx,
  view,
  item,
  rows,
  open,
  onToggle,
  onAll,
}: {
  t: Translate;
  idx: DashIndex;
  view: DashView;
  item: DashItem;
  rows: readonly DashRow[];
  open: ReadonlySet<string>;
  onToggle: (k: string) => void;
  onAll: (keys: readonly string[]) => void;
}) {
  const m = ddMatrixModel(idx, item, rows);
  if (!m) return <NoData text={t('dm.dd.no_matrix')} />;
  const { ra, r2, ca } = m;
  const cell = (a: readonly DashRow[]) => ddFormat(t, m.cell(a), m.ty);
  const line = (a: readonly DashRow[]) => (
    <>
      {ca
        ? m.cks.map((c) => (
            <td key={`c${c}`} className="num">
              {cell(a.filter((r) => m.key(r, ca) === c))}
            </td>
          ))
        : null}
      <td className="num">
        <b>{cell(a)}</b>
      </td>
    </>
  );
  const body = m.rks.slice(0, DD_TABLE_ROWS).flatMap((k) => {
    const a = rows.filter((r) => m.key(r, ra) === k);
    const o = open.has(k);
    const out = [
      <tr
        key={`r${k}`}
        className={selRow(view, item, k)}
        data-dk={k}
        data-di={item.id}
        data-drow={k}
      >
        <td>
          {r2 ? (
            <button
              type="button"
              className="dd-ex"
              aria-expanded={o}
              aria-label={t(o ? 'dm.dd.mx_close' : 'dm.dd.mx_open')}
              data-dmx={k}
              onClick={(e) => {
                e.stopPropagation();
                onToggle(k);
              }}
            >
              {o ? '−' : '+'}
            </button>
          ) : null}
          {ddLabel(t, k, ra, m.lv(ra))}
        </td>
        {line(a)}
      </tr>,
    ];
    if (r2 && o) {
      const subs = [...new Set(a.map((r) => m.key(r, r2)))].sort((p, q) =>
        p.localeCompare(q, 'ru'),
      );
      for (const k2 of subs) {
        out.push(
          <tr key={`r${k}-${k2}`} className="dd-sub">
            <td>
              <span className="dd-l2">{ddLabel(t, k2, r2, m.lv(r2))}</span>
            </td>
            {line(a.filter((r) => m.key(r, r2) === k2))}
          </tr>,
        );
      }
    }
    return out;
  });
  return (
    <div className="dd-tw">
      <table className="dd-tbl dd-mx" data-dd-matrix="">
        <thead>
          <tr>
            <th>
              {ra.name}
              {r2 ? (
                <>
                  {' '}
                  <button
                    type="button"
                    className="dd-lnk"
                    data-dmx-all=""
                    onClick={() => onAll(open.size ? [] : m.rks)}
                  >
                    {t(open.size ? 'dm.dd.mx_close_all' : 'dm.dd.mx_open_all')}
                  </button>
                </>
              ) : null}
            </th>
            {ca
              ? m.cks.map((c) => (
                  <th key={`h${c}`} className="num">
                    {ddLabel(t, c, ca, m.lv(ca), true)}
                  </th>
                ))
              : null}
            <th className="num">{t('dm.dd.total')}</th>
          </tr>
        </thead>
        <tbody>{body}</tbody>
        <tfoot>
          <tr>
            <td>
              <b>{t('dm.dd.total')}</b>
            </td>
            {line(rows)}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** Поиск в срезе: пересчёт через 250 мс после ввода (прототип `oninput` `V.qt`). */
function SearchSlicer({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (q: string) => void;
}) {
  const [q, setQ] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <input
      type="search"
      className={inputClass()}
      value={q}
      placeholder={label}
      aria-label={label}
      data-dsl={id}
      data-dsk="q"
      onChange={(e) => {
        const v = e.target.value;
        setQ(v);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => onChange(v), 250);
      }}
    />
  );
}

/** Ввод денег в срез: человек пишет сомы, в срезе — тыйыны (как в строках). */
const toData = (raw: string, money: boolean) => {
  if (raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? (money ? Math.round(n * 100) : n) : null;
};
const fromData = (v: number | string | null | undefined, money: boolean) =>
  v === null || v === undefined || v === '' ? '' : money ? String(Number(v) / 100) : String(v);

/** Срез (прототип `ddSlHtml`): список с галочками, выпадающий список, плитки, диапазоны, поиск. */
export function DashSlicer({
  t,
  idx,
  item,
  allRows,
  value,
  onChange,
}: {
  t: Translate;
  idx: DashIndex;
  item: DashItem;
  allRows: readonly DashRow[];
  value: DashSlicerValue | undefined;
  onChange: (v: DashSlicerValue) => void;
}) {
  const c = idx.col(item.f);
  if (!c) return <NoData text={t('dm.dd.no_slicer')} />;
  const v = value ?? {};
  const st = item.st ?? 'list';
  const id = item.id;
  if (st === 'date') {
    return (
      <div className="dd-slr">
        <input
          type="date"
          className={inputClass()}
          value={v.from ?? ''}
          aria-label={t('dm.dd.sl.from')}
          data-dsl={id}
          data-dsk="from"
          onChange={(e) => onChange({ ...v, from: e.target.value })}
        />
        <span>—</span>
        <input
          type="date"
          className={inputClass()}
          value={v.to ?? ''}
          aria-label={t('dm.dd.sl.to')}
          data-dsl={id}
          data-dsk="to"
          onChange={(e) => onChange({ ...v, to: e.target.value })}
        />
      </div>
    );
  }
  if (st === 'num') {
    const money = c.type === 'money';
    return (
      <div className="dd-slr">
        <input
          type="number"
          className={inputClass()}
          value={fromData(v.min, money)}
          placeholder={t('dm.dd.sl.min')}
          aria-label={t('dm.dd.sl.min')}
          data-dsl={id}
          data-dsk="min"
          onChange={(e) => onChange({ ...v, min: toData(e.target.value, money) })}
        />
        <span>—</span>
        <input
          type="number"
          className={inputClass()}
          value={fromData(v.max, money)}
          placeholder={t('dm.dd.sl.max')}
          aria-label={t('dm.dd.sl.max')}
          data-dsl={id}
          data-dsk="max"
          onChange={(e) => onChange({ ...v, max: toData(e.target.value, money) })}
        />
      </div>
    );
  }
  if (st === 'search') {
    return (
      <SearchSlicer
        id={id}
        label={t('dm.dd.sl.search', { name: c.name })}
        value={v.q ?? ''}
        onChange={(q) => onChange({ ...v, q })}
      />
    );
  }
  const ks = ddSlicerKeys(idx, allRows, c);
  const on = new Set(v.in ?? []);
  const lb = (k: string) => ddLabel(t, k, c, 'd');
  const toggle = (k: string, yes: boolean) => {
    const s = new Set(on);
    if (yes) s.add(k);
    else s.delete(k);
    onChange({ ...v, in: [...s] });
  };
  if (st === 'drop') {
    return (
      <select
        className={inputClass()}
        value={v.in?.[0] ?? ''}
        aria-label={c.name}
        data-dsl={id}
        data-dsk="one"
        onChange={(e) => onChange({ ...v, in: e.target.value ? [e.target.value] : [] })}
      >
        <option value="">{t('dm.dd.sl.all')}</option>
        {ks.map((k) => (
          <option key={k} value={k}>
            {lb(k)}
          </option>
        ))}
      </select>
    );
  }
  if (st === 'tiles') {
    return (
      <div className="dd-tiles">
        {ks.slice(0, DD_SLICER_TILES).map((k) => (
          <button
            key={k}
            type="button"
            className={`dd-tile${on.has(k) ? ' on' : ''}`}
            aria-pressed={on.has(k)}
            data-dsl={id}
            data-dsv={k}
            onClick={() => toggle(k, !on.has(k))}
          >
            {lb(k)}
          </button>
        ))}
      </div>
    );
  }
  return (
    <div className="dd-sll">
      {ks.slice(0, DD_SLICER_LIST).map((k) => (
        <label key={k} className="dd-chk">
          <input
            type="checkbox"
            className={CHECKBOX_CLASS}
            checked={on.has(k)}
            data-dsl={id}
            data-dsv={k}
            onChange={(e) => toggle(k, e.target.checked)}
          />
          <span>{lb(k)}</span>
        </label>
      ))}
    </div>
  );
}
