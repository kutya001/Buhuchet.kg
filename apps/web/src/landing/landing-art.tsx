import { BRAND_LOGO } from '@buhuchet/ui';
import { useMemo, type CSSProperties } from 'react';
import type { Translate } from '../l10n/translate';
import { LogoBody } from '../shell/brand-intro';
import art from './landing-art.json';
import { spiral } from './landing-fx';

/*
 * Рисунки лендинга (прототип v215 modules/landing-art.js и modules/landing-fx.js): сцены — landing-art.json,
 * собранный из spec/ (`pnpm landing:data`); знак, герб, спираль на фоне и печать — здесь. Надписи внутри
 * сцен — часть картинки (выдуманные фирмы и суммы), в «Локализацию» они не выносятся.
 */

interface ArtItem {
  box: string;
  cls?: string;
  id?: string;
  label?: string;
  body: string;
}
const ART = art as Record<keyof typeof art, ArtItem[]>;

/** Очередь или номер в стилях: `--i`, `--sb` и подобные. */
export const vars = (v: Record<string, string | number>) => v as CSSProperties;

/**
 * Рисунок страницы (прототип landArt). Разметка — свой файл из репозитория, данных посетителя в ней нет:
 * подставляются только спираль логотипа и цены (`fill`).
 */
export function Art({
  name,
  n = 0,
  className = '',
  label,
  fill,
}: {
  name: keyof typeof art;
  n?: number;
  className?: string;
  /** Подпись вместо той, что в файле. */
  label?: string;
  fill?: Record<string, string>;
}) {
  const item = ART[name][n]!;
  const html = useMemo(() => {
    let out = item.body.replaceAll('{sp}', BRAND_LOGO.spiral);
    for (const [k, v] of Object.entries(fill ?? {})) out = out.replaceAll(`{${k}}`, escapeXml(v));
    return { __html: out };
  }, [item, fill]);
  const title = label ?? item.label;
  return (
    <svg
      className={`${item.cls ?? ''} ${className}`.trim() || undefined}
      id={item.id}
      viewBox={item.box}
      focusable="false"
      {...(title ? { role: 'img', 'aria-label': title } : { 'aria-hidden': true })}
      dangerouslySetInnerHTML={html}
    />
  );
}
const escapeXml = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** Значок функции по номеру (прототип `LP_FI`, land.feat.N). */
export const FeatureIcon = ({ n }: { n: number }) => <Art name="icons" n={n - 1} />;

/** Знак в шапке: спираль дорисовывается при открытии и при наведении (прототип landLogo). */
export function LandLogo() {
  return (
    <svg
      className="logo lp-logo-a"
      viewBox={BRAND_LOGO.viewBox}
      aria-hidden="true"
      focusable="false"
    >
      <LogoBody id="lp-lgm" />
    </svg>
  );
}

/**
 * Спираль логотипа на фоне страницы (прототип v145, landBgSp; решение заказчика 18.11.2026): та же
 * спираль, что в знаке. Место и размер, выход из знака в шапке и поворот при прокрутке — landing-fx.
 * `pre` — пока место не посчитано, спираль не видна.
 */
export function BgSpiral() {
  return (
    <div className="lp-bgsp pre" id="lp-bgsp" aria-hidden="true">
      <div className="lp-bgsp-g">
        <svg className="lp-bgsp-s" viewBox={BRAND_LOGO.viewBox} focusable="false">
          <path className="lg-sp" d={BRAND_LOGO.spiral} />
        </svg>
      </div>
    </div>
  );
}

/** Печать после отправки заявки. */
export function Stamp() {
  return (
    <svg className="lp-stamp" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <circle cx="32" cy="32" r="29" />
      <circle className="i" cx="32" cy="32" r="23" />
      <path className="k" d="M21 33l7 7 15-16" />
    </svg>
  );
}

/** Луч солнца герба: i-й из 12, длина l (прототип landEmblem, `r`). */
function ray(i: number, l: number) {
  const a = (i * Math.PI) / 6;
  const x = Math.sin(a);
  const y = -Math.cos(a);
  return `M${(150 + x * 21).toFixed(1)} ${(78 + y * 21).toFixed(1)}L${(150 + x * l).toFixed(1)} ${(78 + y * l).toFixed(1)}`;
}
const RAYS = Array.from({ length: 12 }, (_, i) => ray(i, i % 2 ? 27 : 32)).join('');
/** Спираль Бернулли герба — под весами (прототип v91: вместо «∞»). */
const SPIRAL = spiral(146, 235, 30);

function Pan({ x, side, label }: { x: number; side: 'l' | 'r'; label: string }) {
  return (
    <g className={`e-pan e-pan-${side}`}>
      <path className="e-str" d={`M${x} 124L${x - 17} 160M${x} 124L${x + 17} 160`} />
      <ellipse className={`e-coin e-coin-${side}`} cx={x} cy="157" rx="9" ry="3.2" />
      <path
        className="e-bowl"
        d={`M${x - 22} 160H${x + 22}Q${x + 19} 172 ${x} 172Q${x - 19} 172 ${x - 22} 160Z`}
      />
      <text className="e-lab" x={x} y="188">
        {label}
      </text>
    </g>
  );
}

/** Точка на круге радиуса R вокруг (150, cy) под углом a, градусы от верха. */
const around = (cy: number, R: number, a: number) =>
  [
    (150 + R * Math.sin((a * Math.PI) / 180)).toFixed(1),
    (cy - R * Math.cos((a * Math.PI) / 180)).toFixed(1),
  ] as const;
const MONTHS = 'янв фев мар апр май июн июл авг сен окт ноя дек'.split(' ');

function EmblemCloseUp() {
  return (
    <>
      <g className="lx-x0">
        {Array.from({ length: 9 }, (_, i) => {
          const [x, y] = around(78, 43, i * 40);
          const late = i === 3;
          return (
            <g key={i} className="lx-es" style={vars({ '--i': i })}>
              <circle
                cx={x}
                cy={y}
                r="6"
                fill={`var(--b-${late ? 'red' : 'green'})`}
                stroke="var(--ol)"
                strokeWidth="1.4"
              />
              <path
                d={late ? `M${x} ${+y - 3}v3.4m0 2.4v.1` : `M${+x - 2.6} ${y}l2 2.2 3.4-4`}
                fill="none"
                stroke="hsl(36 38% 98%)"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </g>
          );
        })}
      </g>
      <g className="lx-x1">
        {Array.from({ length: 6 }, (_, i) => (
          <ellipse
            key={i}
            className="lx-ec"
            style={vars({ '--i': i })}
            cx={i % 2 ? 212 : 88}
            cy={156 - 4 * (i >> 1)}
            rx="10"
            ry="3.6"
            fill="var(--b-yellow)"
            stroke="var(--ol)"
            strokeWidth="1.3"
          />
        ))}
      </g>
      <g className="lx-x2">
        {MONTHS.map((m, i) => {
          const [x, y] = around(236.2, 43, i * 30);
          return (
            <text
              key={m}
              className="lx-em"
              style={vars({ '--i': i })}
              x={x}
              y={y}
              textAnchor="middle"
              fontSize="6.4"
              fontWeight="700"
            >
              {m}
            </text>
          );
        })}
      </g>
    </>
  );
}

/**
 * Круглый герб: кольцо с девизом (сверху по-французски, снизу по-русски), в поле солнце, весы с чашами
 * «Дебет» и «Кредит», под ними — спираль Бернулли. Вблизи видно больше (v215): у
 * солнца — отчёты по кругу, один просрочен, на весах — монеты, у спирали — месяцы.
 */
export function Emblem({ t }: { t: Translate }) {
  return (
    <svg
      className="lp-emb-svg"
      viewBox="0 0 300 300"
      role="img"
      aria-label={t('land.emb.aria')}
      focusable="false"
    >
      <defs>
        <clipPath id="lpe-clip">
          <circle cx="150" cy="150" r="110" />
        </clipPath>
        <radialGradient id="lpe-glow">
          <stop offset="0" className="e-g0" />
          <stop offset="1" className="e-g1" />
        </radialGradient>
        <radialGradient id="lpe-fld" cx="50%" cy="38%" r="62%">
          <stop offset="0" className="e-f0" />
          <stop offset="1" className="e-f1" />
        </radialGradient>
        <path id="lpe-top" d="M25 150A125 125 0 0 1 275 150" />
        <path id="lpe-bot" d="M14 150A136 136 0 0 0 286 150" />
      </defs>
      <circle className="e-rip" cx="150" cy="150" r="146" />
      <g className="e-seal">
        <circle className="e-band" cx="150" cy="150" r="146" />
        <circle className="e-edge" cx="150" cy="150" r="143" pathLength={1} />
        <circle className="e-field" cx="150" cy="150" r="117" fill="url(#lpe-fld)" />
        <circle className="e-dots" cx="150" cy="150" r="111" pathLength={1} />
        <text className="e-ring">
          <textPath href="#lpe-top" startOffset="50%" textAnchor="middle">
            {t('land.emb.motto')}
          </textPath>
        </text>
        <text className="e-ring">
          <textPath href="#lpe-bot" startOffset="50%" textAnchor="middle">
            {t('land.emb.motto.r')}
          </textPath>
        </text>
        <path className="e-star" d="M10 150l4-4 4 4-4 4ZM282 150l4-4 4 4-4 4Z" />
      </g>
      <g clipPath="url(#lpe-clip)">
        <g className="lx-zm">
          <g className="e-part e-sun" data-e="sun">
            <circle className="e-glow" cx="150" cy="78" r="42" fill="url(#lpe-glow)" />
            <path className="e-rays" d={RAYS} />
            <circle className="e-core" cx="150" cy="78" r="15" />
          </g>
          <g className="e-part e-scales" data-e="scales">
            <path className="e-post" d="M150 118V197" />
            <path className="e-base" d="M129 205H171L163 196H137Z" />
            <g className="e-beam">
              <path className="e-bar" d="M88 124H212" />
              <Pan x={88} side="l" label={t('land.emb.debit')} />
              <Pan x={212} side="r" label={t('land.emb.credit')} />
              <circle className="e-piv" cx="150" cy="124" r="5" />
            </g>
            <circle className="e-top" cx="150" cy="112" r="4" />
          </g>
          <g className="e-part e-curve" data-e="curve">
            <path className="e-inf" d={SPIRAL} pathLength={1} />
            <path className="e-comet" d={SPIRAL} pathLength={1} />
          </g>
          <EmblemCloseUp />
        </g>
      </g>
    </svg>
  );
}
