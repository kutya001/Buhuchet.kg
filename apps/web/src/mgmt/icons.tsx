'use client';

import { Icon, type IconName } from '@buhuchet/ui';
import type { ReactNode } from 'react';

/*
 * Значок вида денег — один на весь «Учёт» (замечания 02.01.2027, Х4; прототип v229 `MA_ICO`, `maDot`, `maGi`):
 * рисунок говорит, за что деньги, цвет — куда: зелёный пришли, красный ушли, серый — перевод или без направления.
 */

const ICONS: Readonly<Record<string, IconName>> = {
  fee: 'building',
  svc: 'briefcase',
  proj: 'briefcase',
  inc: 'coins',
  tr: 'repeat',
  'own+': 'user',
  'own-': 'user',
  'loan+': 'landmark',
  'loan-': 'repeat',
  money: 'wallet',
  noacc: 'alert',
  fut: 'calendar',
  cap0: 'building',
  net: 'coins',
  'exp:pay': 'users',
  'exp:paytax': 'landmark',
  'exp:intern': 'users',
  'exp:bonus': 'gift',
  'exp:ftax': 'landmark',
  'exp:rent': 'home',
  'exp:util': 'gauge',
  'exp:net': 'globe',
  'exp:soft': 'cloud',
  'exp:ads': 'star',
  'exp:edu': 'grad',
  'exp:car': 'pin',
  'exp:bank': 'cards',
};

/** Куда деньги: пришли, ушли или без направления. */
export type MoneyDir = 1 | -1 | 0;

export const kindIcon = (code: string): IconName => ICONS[code] ?? 'coins';

const TONE = {
  '1': 'bg-ok-bg text-ok',
  '-1': 'bg-danger-bg text-danger',
  '0': 'bg-sel text-muted',
} as const;

/** Значок вида в квадрате 22 px; подпись рядом, поэтому диктору он не нужен. */
export function KindDot({ icon, dir }: { icon: string; dir: MoneyDir }) {
  return (
    <span
      aria-hidden="true"
      data-ma-kind={icon}
      className={`inline-grid h-[22px] w-[22px] flex-none place-items-center rounded-md ${TONE[`${icon === 'tr' ? 0 : dir}`]}`}
    >
      <Icon name={kindIcon(icon)} className="!h-3.5 !w-3.5" />
    </span>
  );
}

/** Значок и название вида одной строкой. */
export function KindLabel({
  icon,
  dir,
  children,
  wrap,
}: {
  icon: string;
  dir: MoneyDir;
  children: ReactNode;
  /** Длинное название переносится, а не обрезается. */
  wrap?: boolean;
}) {
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-2 align-middle">
      <KindDot icon={icon} dir={dir} />
      <span className={`min-w-0 ${wrap ? '' : 'truncate'}`}>{children}</span>
    </span>
  );
}
