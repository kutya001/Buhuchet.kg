'use client';

import { dashAxis, type DashItem, type DashView, type Translate } from '@buhuchet/domain';
import { Icon } from '@buhuchet/ui';
import type { ReactNode } from 'react';
import { ddFormat, ddTextWidth as tw, type DdGroup } from './dash-model';

/*
 * Диаграммы дашборда — свой SVG без библиотек (доработки 11.12.2026, блок 1, пункт 4; блок 2, пункт 2;
 * прототип v207 `ddBars`, `ddLines`, `ddWf`, `ddScatter`, `ddPie`, `ddTree`, `ddFunnel`, `ddCards`):
 * 8 цветов в постоянном порядке (`--dd1`…`--dd8`, `dash.css`), одна ось значений. Часть диаграммы
 * несёт ключ категории (`data-dk`) и элемент (`data-di`) — по ним холст понимает нажатие (связь
 * элементов) и двойное нажатие («Из чего сложилась цифра»); `data-tip` — подсказка при наведении.
 */

export interface ChartProps {
  t: Translate;
  view: DashView;
  item: DashItem;
  title: string;
  g: DdGroup;
  W: number;
  H: number;
  /** Группа по всем строкам без срезов: порядок цветов круговой (прототип `ddPie` `all`). */
  colorOrder?: readonly string[];
}

export const ddColor = (i: number) => `var(--dd${(i % 8) + 1})`;

/** Связь элементов: выбранная часть — ярче, остальные части этого элемента — бледнее (прототип `ddSel`). */
function selClass(view: DashView, item: DashItem, k: string): string {
  const s = view.sel;
  if (!s || s.it !== item.id) return '';
  return s.k === k ? ' dd-on' : ' dd-dim';
}

const tip = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join('\n');

export function NoData({ text }: { text: string }) {
  return (
    <div className="dd-no" data-dd-no="">
      <Icon name="chart" />
      <span>{text}</span>
    </div>
  );
}

function Svg({
  W,
  H,
  label,
  children,
}: {
  W: number;
  H: number;
  label: string;
  children: ReactNode;
}) {
  return (
    <svg
      className="dd-svg"
      viewBox={`0 0 ${W} ${H}`}
      width={W}
      height={H}
      role="img"
      aria-label={label}
    >
      {children}
    </svg>
  );
}

/** Легенда рядов: только если рядов больше одного (прототип `ddLegend`). */
export function Legend({ g }: { g: DdGroup }) {
  if (g.ser.length <= 1) return null;
  return (
    <div className="dd-lg" data-dd-legend="">
      {g.ser.map((s) => (
        <span key={`${s.ci}-${s.name}`}>
          <i style={{ background: ddColor(s.ci) }} />
          {s.name}
        </span>
      ))}
    </div>
  );
}

function share(t: Translate, g: DdGroup, i: number): string {
  const s = g.tot.reduce((a, b) => a + b, 0);
  return s ? t('dm.dd.tip.share', { v: ddFormat(t, (g.tot[i]! / s) * 100, 'pct') }) : '';
}

/** Подписи оси категорий: через одну и реже, чтобы не налезали (прототип `ev`). */
function every(n: number, pw: number, labels: readonly string[]): number {
  const w = Math.max(30, Math.max(0, ...labels.map(tw)) + 8);
  return Math.ceil(n / Math.max(1, Math.floor(pw / w)));
}

interface Seg {
  i: number;
  j: number;
  v0: number;
  v1: number;
  v: number;
}

/** Гистограмма и линейчатая: обычная, с накоплением, 100 % (прототип `ddBars`). */
export function Bars({ t, view, item, title, g, W, H }: ChartProps) {
  const hor = item.k === 'bar';
  const S = g.ser;
  const n = g.ks.length;
  if (!n || !S.length) return <NoData text={t('dm.dd.no_data')} />;
  const st = !!item.mode && S.length > 1;
  const pc = item.mode === 'pct' && S.length > 1;
  const tv = g.ks.map((_, i) => S.reduce((a, s) => a + Math.abs(s.vals[i] || 0), 0) || 1);
  const seg: Seg[] = [];
  g.ks.forEach((_, i) => {
    let a = 0;
    let b = 0;
    S.forEach((s, j) => {
      let v = s.vals[i] || 0;
      if (pc) v = (v / tv[i]!) * 100;
      if (st) {
        if (v >= 0) {
          seg.push({ i, j, v0: a, v1: a + v, v });
          a += v;
        } else {
          seg.push({ i, j, v0: b + v, v1: b, v });
          b += v;
        }
      } else seg.push({ i, j, v0: Math.min(0, v), v1: Math.max(0, v), v });
    });
  });
  const ax = dashAxis(Math.min(0, ...seg.map((x) => x.v0)), Math.max(0, ...seg.map((x) => x.v1)));
  const ty = pc ? 'pct' : S[0]!.ty;
  const tl = ax.t.map((v) => ddFormat(t, v, ty, true));
  const tipOf = (x: Seg) =>
    tip(
      g.full[x.i],
      `${S[x.j]!.name}: ${ddFormat(t, S[x.j]!.vals[x.i], S[x.j]!.ty)}`,
      pc
        ? t('dm.dd.tip.share', { v: ddFormat(t, x.v, 'pct') })
        : S.length === 1 && share(t, g, x.i),
    );
  const marks = (x: Seg) => ({
    'data-dk': g.ks[x.i],
    'data-di': item.id,
    'data-tip': tipOf(x),
    className: `dd-m${selClass(view, item, g.ks[x.i]!)}`,
    fill: ddColor(S[x.j]!.ci),
    rx: 2,
  });
  if (!hor) {
    const L = Math.max(...tl.map(tw)) + 10;
    const B = 20;
    const T = 8;
    const R = 4;
    const pw = W - L - R;
    const ph = H - T - B;
    const band = pw / n;
    const y = (v: number) => T + (ph * (ax.top - v)) / (ax.top - ax.lo);
    const bw = Math.min(band * 0.72, 64);
    const sw = st ? bw : bw / S.length;
    const ev = every(n, pw, g.lab);
    return (
      <Svg W={W} H={H} label={title}>
        {ax.t.map((v, i) => (
          <g key={`t${i}`}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="dd-gl" />
            <text x={L - 6} y={y(v) + 4} textAnchor="end" className="dd-tx">
              {tl[i]}
            </text>
          </g>
        ))}
        {g.lab.map((l, i) =>
          i % ev === 0 ? (
            <text
              key={`l${i}`}
              x={L + band * (i + 0.5)}
              y={H - 5}
              textAnchor="middle"
              className="dd-tx"
            >
              {l}
            </text>
          ) : null,
        )}
        {seg.map((x) => {
          const bx = L + band * x.i + (band - bw) / 2 + (st ? 0 : sw * x.j);
          const y1 = y(x.v1);
          const h = Math.max(x.v ? 1 : 0, y(x.v0) - y1);
          return (
            <rect
              key={`s${x.i}-${x.j}`}
              x={bx + 0.5}
              y={y1}
              width={Math.max(1, sw - 1)}
              height={h}
              {...marks(x)}
            />
          );
        })}
        <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} className="dd-bl" />
      </Svg>
    );
  }
  const L = Math.min(W * 0.38, Math.max(...g.lab.map(tw)) + 12);
  const T = 4;
  const B = 18;
  const R = 16;
  const pw = W - L - R;
  const ph = H - T - B;
  const band = ph / n;
  const x = (v: number) => L + (pw * (v - ax.lo)) / (ax.top - ax.lo);
  const bh = Math.min(band * 0.72, 30);
  const sh = st ? bh : bh / S.length;
  return (
    <Svg W={W} H={H} label={title}>
      {ax.t.map((v, i) => (
        <g key={`t${i}`}>
          <line y1={T} y2={H - B} x1={x(v)} x2={x(v)} className="dd-gl" />
          <text
            y={H - 4}
            x={x(v)}
            textAnchor={i === ax.t.length - 1 ? 'end' : i === 0 && v < 0 ? 'start' : 'middle'}
            className="dd-tx"
          >
            {tl[i]}
          </text>
        </g>
      ))}
      {band >= 11
        ? g.lab.map((l, i) => {
            const s = tw(l) > L - 8 ? `${l.slice(0, Math.floor((L - 8) / 6.3) - 1)}…` : l;
            return (
              <text
                key={`l${i}`}
                x={L - 6}
                y={T + band * (i + 0.5) + 4}
                textAnchor="end"
                className="dd-tx"
              >
                {s}
              </text>
            );
          })
        : null}
      {seg.map((s) => {
        const by = T + band * s.i + (band - bh) / 2 + (st ? 0 : sh * s.j);
        const x0 = x(s.v0);
        const w = Math.max(s.v ? 1 : 0, x(s.v1) - x0);
        return (
          <rect
            key={`s${s.i}-${s.j}`}
            y={by + 0.5}
            x={x0}
            height={Math.max(1, sh - 1)}
            width={w}
            {...marks(s)}
          />
        );
      })}
      <line y1={T} y2={H - B} x1={x(0)} x2={x(0)} className="dd-bl" />
    </Svg>
  );
}

/** График, с областями, столбцы и линия: наведение — по всей полосе категории (прототип `ddLines`). */
export function Lines({ t, view, item, title, g, W, H }: ChartProps) {
  const S = g.ser;
  const n = g.ks.length;
  if (!n || !S.length) return <NoData text={t('dm.dd.no_data')} />;
  const cb = item.k === 'combo' && S.length > 1;
  const bs = cb ? [S[0]!] : [];
  const ls = cb ? S.slice(1) : S;
  const all = S.flatMap((s) => s.vals);
  const ax = dashAxis(Math.min(0, ...all), Math.max(0, ...all));
  const tl = ax.t.map((v) => ddFormat(t, v, S[0]!.ty, true));
  const L = Math.max(...tl.map(tw)) + 10;
  const B = 20;
  const T = 8;
  const R = 6;
  const pw = W - L - R;
  const ph = H - T - B;
  const band = pw / n;
  const y = (v: number) => T + (ph * (ax.top - v)) / (ax.top - ax.lo);
  const X = (i: number) => L + band * (i + 0.5);
  const ev = every(n, pw, g.lab);
  return (
    <Svg W={W} H={H} label={title}>
      {ax.t.map((v, i) => (
        <g key={`t${i}`}>
          <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="dd-gl" />
          <text x={L - 6} y={y(v) + 4} textAnchor="end" className="dd-tx">
            {tl[i]}
          </text>
        </g>
      ))}
      {g.lab.map((l, i) =>
        i % ev === 0 ? (
          <text key={`l${i}`} x={X(i)} y={H - 5} textAnchor="middle" className="dd-tx">
            {l}
          </text>
        ) : null,
      )}
      {bs.map((s) => {
        const bw = Math.min(band * 0.6, 48);
        return s.vals.map((v, i) => (
          <rect
            key={`b${i}`}
            x={X(i) - bw / 2}
            y={y(Math.max(0, v))}
            width={bw}
            height={Math.abs(y(v) - y(0))}
            rx={2}
            fill={ddColor(s.ci)}
            className={`dd-m${selClass(view, item, g.ks[i]!)}`}
            style={{ pointerEvents: 'none' }}
          />
        ));
      })}
      {ls.map((s) => {
        const pts = s.vals.map((v, i) => `${X(i)},${y(v)}`).join(' ');
        return (
          <g key={`ln${s.ci}`}>
            {item.k === 'area' ? (
              <polygon
                points={`${X(0)},${y(0)} ${pts} ${X(n - 1)},${y(0)}`}
                fill={ddColor(s.ci)}
                opacity={0.16}
                style={{ pointerEvents: 'none' }}
              />
            ) : null}
            <polyline
              points={pts}
              fill="none"
              stroke={ddColor(s.ci)}
              strokeWidth={2}
              strokeLinejoin="round"
              style={{ pointerEvents: 'none' }}
            />
            {n <= 40
              ? s.vals.map((v, i) => (
                  <circle
                    key={`c${i}`}
                    cx={X(i)}
                    cy={y(v)}
                    r={4}
                    fill={ddColor(s.ci)}
                    stroke="var(--bu-pane)"
                    strokeWidth={2}
                    className={selClass(view, item, g.ks[i]!).trim() || undefined}
                    style={{ pointerEvents: 'none' }}
                  />
                ))
              : null}
          </g>
        );
      })}
      <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} className="dd-bl" />
      {g.ks.map((k, i) => (
        <rect
          key={`h${i}`}
          x={X(i) - band / 2}
          y={T}
          width={band}
          height={ph}
          fill="transparent"
          className="dd-hit"
          data-dk={k}
          data-di={item.id}
          data-tip={tip(g.full[i], ...S.map((s) => `${s.name}: ${ddFormat(t, s.vals[i], s.ty)}`))}
        />
      ))}
    </Svg>
  );
}

/** Каскадная: рост — цвет 1, снижение — цвет 2, итог — бледный (прототип `ddWf`). */
export function Waterfall({ t, view, item, title, g, W, H }: ChartProps) {
  const s = g.ser[0];
  const n = g.ks.length;
  if (!n || !s) return <NoData text={t('dm.dd.no_data')} />;
  const seg: { i: number; v0: number; v1: number; v: number; tot: boolean }[] = [];
  let a = 0;
  for (let i = 0; i < s.vals.length; i++) {
    const v = s.vals[i]!;
    seg.push({ i, v0: a, v1: a + v, v, tot: false });
    a += v;
  }
  seg.push({ i: n, v0: 0, v1: a, v: a, tot: true });
  const ax = dashAxis(
    Math.min(0, ...seg.map((x) => Math.min(x.v0, x.v1))),
    Math.max(0, ...seg.map((x) => Math.max(x.v0, x.v1))),
  );
  const tl = ax.t.map((v) => ddFormat(t, v, s.ty, true));
  const L = Math.max(...tl.map(tw)) + 10;
  const B = 20;
  const T = 8;
  const R = 4;
  const pw = W - L - R;
  const ph = H - T - B;
  const band = pw / (n + 1);
  const y = (v: number) => T + (ph * (ax.top - v)) / (ax.top - ax.lo);
  const bw = Math.min(band * 0.7, 56);
  const labs = [...g.lab, t('dm.dd.total')];
  const ev = every(n + 1, pw, labs);
  return (
    <Svg W={W} H={H} label={title}>
      {ax.t.map((v, i) => (
        <g key={`t${i}`}>
          <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="dd-gl" />
          <text x={L - 6} y={y(v) + 4} textAnchor="end" className="dd-tx">
            {tl[i]}
          </text>
        </g>
      ))}
      {labs.map((l, i) =>
        i % ev === 0 || i === n ? (
          <text
            key={`l${i}`}
            x={L + band * (i + 0.5)}
            y={H - 5}
            textAnchor="middle"
            className="dd-tx"
          >
            {l}
          </text>
        ) : null,
      )}
      {seg.map((x) => {
        const y1 = y(Math.max(x.v0, x.v1));
        const h = Math.max(1, Math.abs(y(x.v0) - y(x.v1)));
        const fill = x.tot ? 'var(--bu-faint)' : x.v >= 0 ? ddColor(0) : ddColor(1);
        const what = x.tot ? 'dm.dd.tip.total' : x.v >= 0 ? 'dm.dd.tip.rise' : 'dm.dd.tip.fall';
        return (
          <rect
            key={`s${x.i}`}
            x={L + band * x.i + (band - bw) / 2}
            y={y1}
            width={bw}
            height={h}
            rx={2}
            fill={fill}
            className={`dd-m${x.tot ? '' : selClass(view, item, g.ks[x.i]!)}`}
            {...(x.tot ? {} : { 'data-dk': g.ks[x.i], 'data-di': item.id })}
            data-tip={tip(
              x.tot ? t('dm.dd.total') : g.full[x.i],
              t(what, { v: ddFormat(t, x.v, s.ty) }),
            )}
          />
        );
      })}
      <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} className="dd-bl" />
    </Svg>
  );
}

/** Точечная: точка на категорию, X — первое значение, Y — второе (прототип `ddScatter`). */
export function Scatter({ t, view, item, title, g, W, H }: ChartProps) {
  const [a, b] = g.ser;
  if (!a || !b) return <NoData text={t('dm.dd.no_xy')} />;
  if (!g.ks.length) return <NoData text={t('dm.dd.no_data')} />;
  const xa = dashAxis(Math.min(0, ...a.vals), Math.max(0, ...a.vals));
  const ya = dashAxis(Math.min(0, ...b.vals), Math.max(0, ...b.vals));
  const tl = ya.t.map((v) => ddFormat(t, v, b.ty, true));
  const L = Math.max(...tl.map(tw)) + 10;
  const B = 30;
  const T = 8;
  const R = 12;
  const pw = W - L - R;
  const ph = H - T - B;
  const X = (v: number) => L + (pw * (v - xa.lo)) / (xa.top - xa.lo);
  const Y = (v: number) => T + (ph * (ya.top - v)) / (ya.top - ya.lo);
  return (
    <Svg W={W} H={H} label={title}>
      {ya.t.map((v, i) => (
        <g key={`y${i}`}>
          <line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} className="dd-gl" />
          <text x={L - 6} y={Y(v) + 4} textAnchor="end" className="dd-tx">
            {tl[i]}
          </text>
        </g>
      ))}
      {xa.t.map((v, i) => (
        <text
          key={`x${i}`}
          x={X(v)}
          y={H - 16}
          textAnchor={i === xa.t.length - 1 ? 'end' : 'middle'}
          className="dd-tx"
        >
          {ddFormat(t, v, a.ty, true)}
        </text>
      ))}
      <text x={L + pw / 2} y={H - 2} textAnchor="middle" className="dd-tx dd-axl">
        {`${a.name} →`}
      </text>
      {g.ks.map((k, i) => (
        <circle
          key={`p${i}`}
          cx={X(a.vals[i]!)}
          cy={Y(b.vals[i]!)}
          r={5}
          fill={ddColor(0)}
          fillOpacity={0.75}
          stroke="var(--bu-pane)"
          strokeWidth={2}
          className={`dd-m${selClass(view, item, k)}`}
          data-dk={k}
          data-di={item.id}
          data-tip={tip(
            g.full[i] || t('dm.dd.total'),
            `${a.name}: ${ddFormat(t, a.vals[i], a.ty)}`,
            `${b.name}: ${ddFormat(t, b.vals[i], b.ty)}`,
          )}
        />
      ))}
    </Svg>
  );
}

interface PiePart {
  k: string | null;
  l: string;
  v: number;
  c: number;
}

/**
 * Доли круговой: 7 крупнейших и «Прочие»; цвет — по порядку категории во всех строках (срез и нажатие
 * его не меняют), без повторов (прототип `ddPie`).
 */
export function piePartsOf(g: DdGroup, others: string, order: readonly string[]): PiePart[] {
  const s = g.ser[0];
  if (!s) return [];
  const ix = g.ks
    .map((_, i) => i)
    .filter((i) => s.vals[i]! > 0)
    .sort((a, b) => s.vals[b]! - s.vals[a]!);
  const ord = new Map(order.map((k, i) => [k, i]));
  const part: PiePart[] = ix.slice(0, 7).map((i) => ({
    k: g.ks[i]!,
    l: g.full[i]!,
    v: s.vals[i]!,
    c: Math.min(6, ord.get(g.ks[i]!) ?? 6),
  }));
  if (ix.length > 7) {
    part.push({ k: null, l: others, v: ix.slice(7).reduce((a, i) => a + s.vals[i]!, 0), c: -1 });
  }
  const used = new Set<number>();
  for (const p of part) {
    if (p.c < 0) continue;
    while (used.has(p.c)) p.c = (p.c + 1) % 7;
    used.add(p.c);
  }
  return part;
}

/** Круговая и кольцевая (прототип `ddPie`): справа легенда, если место шире высоты в 1,35 раза. */
export function Pie({ t, view, item, title, g, W, H, colorOrder }: ChartProps) {
  const s = g.ser[0];
  if (!s || !g.ks.length) return <NoData text={t('dm.dd.no_data')} />;
  const part = piePartsOf(g, t('dm.dd.others'), colorOrder ?? g.ks);
  if (!part.length) return <NoData text={t('dm.dd.no_positive')} />;
  const sum = part.reduce((a, p) => a + p.v, 0);
  const side = W > H * 1.35;
  const R = Math.max(
    20,
    Math.min(
      side ? H / 2 - 8 : W / 2 - 8,
      side ? W * 0.3 : (H - 18 * Math.min(part.length, 4)) / 2 - 8,
    ),
  );
  const cx = side ? R + 8 : W / 2;
  const cy = side ? H / 2 : R + 8;
  const ri = item.k === 'donut' ? R * 0.6 : 0;
  // Углы начала частей: каждая начинается там, где кончилась прежняя (сверху, по часовой стрелке).
  const starts: number[] = [];
  for (let i = 0, a = -Math.PI / 2; i < part.length; i++) {
    starts.push(a);
    a += (part[i]!.v / sum) * Math.PI * 2;
  }
  const P = (r: number, a: number) => `${cx + r * Math.cos(a)},${cy + r * Math.sin(a)}`;
  const fillOf = (p: PiePart) => (p.c < 0 ? 'var(--bu-faint)' : ddColor(p.c));
  const paths = part.map((p, i) => {
    const a0 = starts[i]!;
    const a1 = a0 + (p.v / sum) * Math.PI * 2;
    const lg = a1 - a0 > Math.PI ? 1 : 0;
    const full = part.length === 1;
    const circle = (r: number, sweep: 0 | 1) =>
      `M${cx - r},${cy}a${r},${r} 0 1,${sweep} ${2 * r},0a${r},${r} 0 1,${sweep} ${-2 * r},0`;
    const d = full
      ? ri
        ? `${circle(R, 0)}${circle(ri, 1)}`
        : circle(R, 0)
      : ri
        ? `M${P(R, a0)}A${R},${R} 0 ${lg},1 ${P(R, a1)}L${P(ri, a1)}A${ri},${ri} 0 ${lg},0 ${P(ri, a0)}Z`
        : `M${cx},${cy}L${P(R, a0)}A${R},${R} 0 ${lg},1 ${P(R, a1)}Z`;
    return (
      <path
        key={`p${i}`}
        d={d}
        fill={fillOf(p)}
        fillRule="evenodd"
        stroke="var(--bu-pane)"
        strokeWidth={2}
        className={`dd-m${p.k === null ? '' : selClass(view, item, p.k)}`}
        {...(p.k === null ? {} : { 'data-dk': p.k, 'data-di': item.id })}
        data-tip={tip(
          p.l,
          `${s.name}: ${ddFormat(t, p.v, s.ty)}`,
          t('dm.dd.tip.share', { v: ddFormat(t, (p.v / sum) * 100, 'pct') }),
        )}
      />
    );
  });
  return (
    <div className={`dd-pie${side ? ' dd-pl' : ''}`}>
      <Svg W={side ? R * 2 + 16 : W} H={side ? H : R * 2 + 16} label={title}>
        {paths}
        {ri ? (
          <>
            <text x={cx} y={cy - 2} textAnchor="middle" className="dd-ct">
              {ddFormat(t, sum, s.ty, true)}
            </text>
            <text x={cx} y={cy + 14} textAnchor="middle" className="dd-tx">
              {t('dm.dd.all')}
            </text>
          </>
        ) : null}
      </Svg>
      <div className="dd-lg dd-lgv">
        {part.map((p, i) => (
          <span key={`g${i}`}>
            <i style={{ background: fillOf(p) }} />
            {p.l} <b>{ddFormat(t, (p.v / sum) * 100, 'pct')}</b>
          </span>
        ))}
      </div>
    </div>
  );
}

export interface TreeCell {
  k: string;
  l: string;
  v: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Раскладка древовидной карты: пополам по сумме вдоль длинной стороны, не больше 40 (прототип `ddTree`). */
export function treeLayout(
  items: readonly { k: string; l: string; v: number }[],
  W: number,
  H: number,
): TreeCell[] {
  const L = items
    .filter((x) => x.v > 0)
    .slice()
    .sort((a, b) => b.v - a.v)
    .slice(0, 40);
  const out: TreeCell[] = [];
  const cut = (a: typeof L, x: number, y: number, w: number, h: number) => {
    if (!a.length) return;
    if (a.length === 1) {
      out.push({ ...a[0]!, x, y, w, h });
      return;
    }
    const tot = a.reduce((q, z) => q + z.v, 0);
    let acc = 0;
    let i = 0;
    while (i < a.length - 1 && acc + a[i]!.v < tot / 2) acc += a[i++]!.v;
    if (i === 0) {
      acc = a[0]!.v;
      i = 1;
    }
    const f = acc / tot;
    if (w >= h) {
      cut(a.slice(0, i), x, y, w * f, h);
      cut(a.slice(i), x + w * f, y, w * (1 - f), h);
    } else {
      cut(a.slice(0, i), x, y, w, h * f);
      cut(a.slice(i), x, y + h * f, w, h * (1 - f));
    }
  };
  cut(L, 0, 0, W, H);
  return out;
}

/** Древовидная карта: один цвет, яркость — по величине (прототип `ddTree`). */
export function Tree({ t, view, item, title, g, W, H }: ChartProps) {
  const s = g.ser[0];
  if (!s) return <NoData text={t('dm.dd.no_data')} />;
  const cells = treeLayout(
    g.ks.map((k, i) => ({ k, l: g.full[i]!, v: s.vals[i]! })),
    W,
    H,
  );
  if (!cells.length) return <NoData text={t('dm.dd.no_positive')} />;
  const mx = Math.max(...cells.map((c) => c.v));
  const sum = cells.reduce((a, c) => a + c.v, 0);
  return (
    <Svg W={W} H={H} label={title}>
      {cells.map((p, i) => {
        const op = 0.35 + (0.65 * p.v) / mx;
        const dark = op < 0.62 ? ' dd-tld' : '';
        const lab = p.l.length > p.w / 7 ? `${p.l.slice(0, Math.floor(p.w / 7) - 1)}…` : p.l;
        return (
          <g
            key={`c${i}`}
            className={`dd-m${selClass(view, item, p.k)}`}
            data-dk={p.k}
            data-di={item.id}
            data-tip={tip(
              p.l,
              `${s.name}: ${ddFormat(t, p.v, s.ty)}`,
              t('dm.dd.tip.share', { v: ddFormat(t, (p.v / sum) * 100, 'pct') }),
            )}
          >
            <rect
              x={p.x + 1}
              y={p.y + 1}
              width={Math.max(0, p.w - 2)}
              height={Math.max(0, p.h - 2)}
              rx={3}
              fill={ddColor(0)}
              fillOpacity={op}
            />
            {p.w > 60 && p.h > 34 ? (
              <>
                <text x={p.x + 7} y={p.y + 17} className={`dd-tl${dark}`}>
                  {lab}
                </text>
                <text x={p.x + 7} y={p.y + 32} className={`dd-tl dd-tlv${dark}`}>
                  {ddFormat(t, p.v, s.ty, true)}
                </text>
              </>
            ) : null}
          </g>
        );
      })}
    </Svg>
  );
}

/** Воронка: категории по убыванию, доля от первой ступени, не больше 12 (прототип `ddFunnel`). */
export function Funnel({ t, view, item, title, g, W, H }: ChartProps) {
  const s = g.ser[0];
  if (!s) return <NoData text={t('dm.dd.no_data')} />;
  const L = g.ks
    .map((k, i) => ({ k, l: g.full[i]!, v: s.vals[i]! }))
    .filter((x) => x.v > 0)
    .sort((a, b) => b.v - a.v)
    .slice(0, 12);
  if (!L.length) return <NoData text={t('dm.dd.no_data')} />;
  const bh = Math.min(36, (H - 4) / L.length);
  const mx = L[0]!.v;
  const lw = Math.min(W * 0.34, Math.max(...L.map((x) => tw(x.l))) + 10);
  const pw = W - lw - 8;
  return (
    <Svg W={W} H={Math.max(H, L.length * bh + 4)} label={title}>
      {L.map((p, i) => {
        const w = Math.max(2, (pw * p.v) / mx);
        const x = lw + (pw - w) / 2;
        const y = i * bh + 2;
        const lab = p.l.length > lw / 6.3 ? `${p.l.slice(0, Math.floor(lw / 6.3) - 1)}…` : p.l;
        return (
          <g key={`f${i}`}>
            <text x={lw - 6} y={y + bh / 2 + 4} textAnchor="end" className="dd-tx">
              {lab}
            </text>
            <rect
              x={x}
              y={y + 1}
              width={w}
              height={bh - 3}
              rx={3}
              fill={ddColor(0)}
              className={`dd-m${selClass(view, item, p.k)}`}
              data-dk={p.k}
              data-di={item.id}
              data-tip={tip(
                p.l,
                `${s.name}: ${ddFormat(t, p.v, s.ty)}`,
                t('dm.dd.tip.first', { v: ddFormat(t, (p.v / mx) * 100, 'pct') }),
              )}
            />
            {bh > 16 ? (
              <text x={lw + pw / 2} y={y + bh / 2 + 4} textAnchor="middle" className="dd-tl dd-tlc">
                {ddFormat(t, p.v, s.ty, true)}
              </text>
            ) : null}
          </g>
        );
      })}
    </Svg>
  );
}

/** Карточка, несколько чисел, индикатор с целью (прототип `ddCards`). */
export function Cards({ t, item, g }: ChartProps) {
  const S = g.ser;
  if (!S.length) return <NoData text={t('dm.dd.no_value')} />;
  const sum = (s: (typeof S)[number]) => s.vals.reduce((a, b) => a + b, 0);
  if (item.k === 'kpi') {
    const a = S[0]!;
    const act = sum(a);
    const own = item.goal !== null && item.goal !== undefined;
    const goal = own ? Number(item.goal) : S[1] ? sum(S[1]) : null;
    const p = goal ? (act / goal) * 100 : null;
    const ok = p !== null && p >= 100;
    return (
      <div className="dd-kpi" data-dd-kpi="">
        <span className="dd-big">{ddFormat(t, act, a.ty)}</span>
        <span className="dd-hint">{a.name}</span>
        {goal !== null ? (
          <>
            <div className="dd-pb">
              <i style={{ width: `${Math.min(100, Math.max(0, p ?? 0))}%` }} />
            </div>
            <span className={`dd-kg ${ok ? 'ok' : 'no'}`}>
              <Icon name={ok ? 'check' : 'alert'} size="sm" />
              {t('dm.dd.goal_line', {
                state: t(ok ? 'dm.dd.goal_ok' : 'dm.dd.goal_no'),
                p: ddFormat(t, p, 'pct'),
                goal: ddFormat(t, goal, a.ty),
              })}
              {S[1] && !own ? ` (${S[1].name.toLowerCase()})` : ''}
            </span>
          </>
        ) : (
          <span className="text-faint">{t('dm.dd.goal_none')}</span>
        )}
      </div>
    );
  }
  return (
    <div className="dd-cards">
      {S.slice(0, item.k === 'card' ? 1 : 6).map((s) => {
        const v = sum(s);
        return (
          <div key={`${s.ci}`} className="dd-card" data-tip={tip(s.name, ddFormat(t, v, s.ty))}>
            <span className="dd-big">
              {ddFormat(t, v, s.ty, (s.ty === 'money' ? v / 100 : v) >= 1e7)}
            </span>
            <span className="dd-hint">{s.name}</span>
          </div>
        );
      })}
    </div>
  );
}

/** Диаграмма по виду элемента; таблица, матрица и срез рисуются отдельно (`dash-tables.tsx`). */
export const CHARTS: Partial<Record<DashItem['k'], (p: ChartProps) => ReactNode>> = {
  col: Bars,
  bar: Bars,
  line: Lines,
  area: Lines,
  combo: Lines,
  wf: Waterfall,
  scatter: Scatter,
  pie: Pie,
  donut: Pie,
  tree: Tree,
  funnel: Funnel,
  card: Cards,
  multi: Cards,
  kpi: Cards,
};
