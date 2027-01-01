'use client';

import { formatSom, parseSom } from '@buhuchet/domain';
import type { FirmMethods, FirmSettingsRequest, FirmSettingsView } from '@buhuchet/shared';
import { useState } from 'react';
import { useT } from '../../l10n/provider';

/*
 * Черновик настройки учёта: одни и те же части у шагов и у окна «Настройки управленческого учёта»
 * (прототип v229 maPartSince…maSaveMet). Проверка полей здесь, решает сервер.
 */

export const METHODS = ['salary', 'fee', 'cp', 'rep', 'prem'] as const;
export type MethodKey = (typeof METHODS)[number];
export type SumMethod = Exclude<MethodKey, 'prem'>;

export interface SetupDraft {
  month: string;
  tariff: string;
  openings: Record<string, string>;
  on: Record<MethodKey, boolean>;
  value: Record<SumMethod, string>;
  by: Record<string, string>;
}

export type SetupPart = 'since' | 'acc' | 'met';

const money = (v: number) => (v ? formatSom(v, 'auto') : '');
const percent = (v: number) => (v ? String(v).replace('.', ',') : '');

const draftOf = (v: FirmSettingsView): SetupDraft => ({
  month: v.month,
  tariff: v.tariff,
  openings: Object.fromEntries(v.accounts.map((a) => [a.key, money(a.opening)])),
  on: Object.fromEntries(METHODS.map((k) => [k, v.methods[k].on])) as SetupDraft['on'],
  value: {
    salary: money(v.methods.salary.v),
    fee: percent(v.methods.fee.v),
    cp: money(v.methods.cp.v),
    rep: money(v.methods.rep.v),
  },
  by: Object.fromEntries(
    Object.entries(v.methods.rep.by).map(([k, n]) => [k, formatSom(n, 'auto')]),
  ),
});

const parsePercent = (text: string): number | null => {
  const s = text.trim().replace(',', '.');
  return /^\d+(\.\d{1,2})?$/.test(s) ? Number(s) : null;
};

export interface Setup {
  view: FirmSettingsView;
  draft: SetupDraft;
  errors: Readonly<Record<string, string>>;
  /** «Включите хотя бы один метод». */
  noMethod: boolean;
  edit: (next: Partial<SetupDraft>) => void;
  setErrors: (e: Record<string, string>) => void;
  /** Правки частей для запроса; `null` — в полях ошибки. Ничего не изменилось — пустой объект. */
  collect: (parts: readonly SetupPart[]) => Omit<FirmSettingsRequest, 'version'> | null;
}

export function useSetup(view: FirmSettingsView): Setup {
  const t = useT();
  const [draft, setDraft] = useState(() => draftOf(view));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [noMethod, setNoMethod] = useState(false);

  const collect: Setup['collect'] = (parts) => {
    const bad: Record<string, string> = {};
    const out: Omit<FirmSettingsRequest, 'version'> = {};
    let none = false;
    if (parts.includes('since')) {
      if (!/^\d{4}-\d{2}$/.test(draft.month)) bad.month = t('ma.set.since_bad');
      else if (draft.month !== view.month) out.month = draft.month as FirmSettingsView['month'];
      if (draft.tariff !== view.tariff) out.tariff = draft.tariff;
    }
    if (parts.includes('acc')) {
      const openings = view.accounts.flatMap((a) => {
        const text = draft.openings[a.key]?.trim() ?? '';
        const opening = text ? parseSom(text) : 0;
        if (opening === null) {
          bad[a.key] = t('ma.set.sum_bad');
          return [];
        }
        return opening === a.opening ? [] : [{ account: a.key, opening }];
      });
      if (openings.length) out.openings = openings;
    }
    if (parts.includes('met')) {
      const sum = (k: SumMethod): number => {
        const text = draft.value[k].trim();
        const n = text ? (k === 'fee' ? parsePercent(text) : parseSom(text)) : 0;
        if (n === null || n < 0 || (draft.on[k] && !n)) bad[k] = t('ma.set.num_bad');
        else if (k === 'fee' && n > 100) bad[k] = t('ma.set.pct_bad');
        return n ?? 0;
      };
      const by: Record<string, number> = {};
      for (const [code, text] of Object.entries(draft.by)) {
        if (!text.trim()) continue;
        const n = parseSom(text);
        if (n === null || n < 0) bad[`by-${code}`] = t('ma.set.sum_bad');
        else by[code] = n;
      }
      const methods: FirmMethods = {
        salary: { on: draft.on.salary, v: sum('salary') },
        fee: { on: draft.on.fee, v: sum('fee') },
        cp: { on: draft.on.cp, v: sum('cp') },
        rep: { on: draft.on.rep, v: sum('rep'), by },
        prem: { on: draft.on.prem },
      };
      none = METHODS.every((k) => !draft.on[k]);
      if (!sameMethods(methods, view.methods)) out.methods = methods;
    }
    setErrors(bad);
    setNoMethod(none);
    return Object.keys(bad).length || none ? null : out;
  };

  return {
    view,
    draft,
    errors,
    noMethod,
    edit: (next) => setDraft((d) => ({ ...d, ...next })),
    setErrors,
    collect,
  };
}

function sameMethods(a: FirmMethods, b: FirmMethods): boolean {
  const by = (m: FirmMethods) => JSON.stringify(Object.entries(m.rep.by).sort());
  return (
    METHODS.every((k) => a[k].on === b[k].on) &&
    a.salary.v === b.salary.v &&
    a.fee.v === b.fee.v &&
    a.cp.v === b.cp.v &&
    a.rep.v === b.rep.v &&
    by(a) === by(b)
  );
}
