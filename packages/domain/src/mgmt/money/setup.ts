import type { YearMonth } from '../../common/months';

/*
 * Настройка учёта и статьи расходов (ТЗ «Доработки 01.01.2027», П1, П3, П15; прототип
 * modules/mgmt-core.js — `MA_CATS`, `MA_METS`; modules/mgmt-setup.js — `MA_WIZ`, `maSinceMax`).
 */

/** Служебные статьи: заполняются сами, вручную не выбираются. */
export const FIRM_SYSTEM_CATEGORIES = ['pay', 'paytax', 'intern', 'bonus'] as const;
export type FirmSystemCategory = (typeof FIRM_SYSTEM_CATEGORIES)[number];
/** Комиссия за перевод — расход этой статьи. */
export const FIRM_BANK_CATEGORY = 'bank';

/** Шаги настройки по порядку. */
export const FIRM_SETUP_STEPS = ['since', 'acc', 'met', 'ppl', 'who', 'rec', 'try'] as const;
export type FirmSetupStep = (typeof FIRM_SETUP_STEPS)[number];

/** «Вести учёт с»: почему месяц не подходит (прототип `maSaveSince`). */
export type FirmStartProblem =
  | { code: 'not_started' }
  /** Есть закрытый месяц: сначала его открывают. */
  | { code: 'has_closed' }
  /** За этот месяц утверждён документ начисления: позже начать нельзя. */
  | { code: 'after_sheet'; month: YearMonth };

export function firmStartProblem(
  next: YearMonth,
  o: {
    current: YearMonth;
    today: YearMonth;
    hasClosed: boolean;
    firstApproved: YearMonth | null;
  },
): FirmStartProblem | null {
  if (next === o.current) return null;
  if (o.hasClosed) return { code: 'has_closed' };
  if (next > o.today) return { code: 'not_started' };
  if (o.firstApproved && next > o.firstApproved)
    return { code: 'after_sheet', month: o.firstApproved };
  return null;
}

/** Название без учёта регистра, пробелов по краям и двойных пробелов — как сравнивает прототип (`norm`). */
export const firmNameKey = (name: string): string => name.trim().replace(/\s+/g, ' ').toLowerCase();
