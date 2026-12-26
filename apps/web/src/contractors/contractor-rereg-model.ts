import {
  formatSom,
  monthLabel,
  reregDefaults,
  reregProblem,
  splitPhone,
  type PhoneCodeOption,
  type ReregMonths,
  type Translate,
  type YearMonth,
} from '@buhuchet/domain';
import type { Contractor, ReregRequest } from '@buhuchet/shared';
import type { ContractorDraft } from './contractor-form-model';

/*
 * Перерегистрация в форме «Новый контрагент» (доработки 26.12.2026, П6; прототип modules/rereg.js `reregPrefill`,
 * `reregChecks`): что переносится со старой карточки и что не так с месяцами. Сервер проверяет всё заново.
 */

export interface ReregState extends ReregMonths {
  reason: string;
  moveChat: boolean;
}

export type ReregField = 'rereg.from' | 'till' | 'reregReason';

/** Старая карточка и, после «Заполнить из свидетельства», уже выбранные месяцы. */
export interface ReregPrefill {
  old: Contractor;
  state?: ReregState;
}

export const reregState = (current: YearMonth): ReregState => ({
  ...reregDefaults(current),
  reason: '',
  moveChat: true,
});

/**
 * Черновик новой карточки: контакты, ответственный, вид деятельности, основания, стоимость и «обязателен
 * файл» — со старой; ИНН, название, форму, УГНС и режим вводят заново. `docs` — заполнено из документов: их
 * сведения важнее, форма и режим остаются.
 */
export function reregDraft(
  base: ContractorDraft,
  old: Contractor,
  o: {
    docs: boolean;
    from: YearMonth;
    codes: readonly PhoneCodeOption[];
    employees: readonly { id: string }[];
  },
): ContractorDraft {
  const gked = { gked: old.gked, gkedExtra: old.gkedExtra.map((g) => ({ ...g })) };
  return {
    ...base,
    kind: old.kind,
    ...(o.docs
      ? base.gked
        ? {}
        : gked
      : {
          ...gked,
          formCode: '',
          regimeCode: '',
          regime2Code: '',
          bizSize: old.bizSize,
          bases: old.bases.map((b) => b.code),
        }),
    phone: base.phone.local ? base.phone : splitPhone(old.phone, o.codes),
    contact: base.contact || old.contact,
    head: base.head || old.head,
    responsibleId:
      old.responsible && o.employees.some((e) => e.id === old.responsible!.id)
        ? old.responsible.id
        : base.responsibleId,
    startDate: `${o.from}-01`,
    fee: old.tariff ? formatSom(old.tariff.amount, 'auto') : '',
    period: old.tariff?.period ?? 'M',
    firstMonth: 'full',
    needReceiptFile: old.needReceiptFile,
    needPayFile: old.needPayFile,
  };
}

export interface ReregCheckContext {
  current: YearMonth;
  start: YearMonth;
  oneOff: boolean;
  /** Право «Менять журнал тарифов»: можно выбирать прошлые месяцы. */
  past: boolean;
}

/** «Причина»: у постоянного, когда последний месяц старой карточки прошёл. */
export const reregNeedsReason = (s: ReregState, cx: ReregCheckContext): boolean =>
  !cx.oneOff && !!s.till && s.till < cx.current;

/** Ошибки блока «Старая карточка» (прототип `reregErrF`, `reregErrT`). */
export function reregErrors(
  s: ReregState,
  cx: ReregCheckContext,
  t: Translate,
): Partial<Record<ReregField, string>> {
  const out: Partial<Record<ReregField, string>> = {};
  const month = { month: monthLabel(cx.start) };
  // Каждое поле проверяется отдельно: второе берётся заведомо подходящим.
  const one = (m: ReregMonths) => {
    const p = reregProblem(m, cx);
    return p ? t(`err.${p.code}`, month) : undefined;
  };
  const from = s.from ? one({ from: s.from, till: cx.current }) : t('rereg.impact_month');
  const till = s.till ? one({ from: cx.current, till: s.till }) : t('rereg.impact_month');
  if (from) out['rereg.from'] = from;
  if (till) out.till = till;
  if (reregNeedsReason(s, cx) && !s.reason.trim()) out.reregReason = t('err.rereg_reason');
  return out;
}

export const reregRequestOf = (old: Contractor, s: ReregState): ReregRequest => ({
  contractorId: old.id,
  till: s.till,
  reason: s.reason.trim(),
  moveChat: s.moveChat,
});
