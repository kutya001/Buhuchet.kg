import type { UiTextDefault } from './texts';

/** Тексты «Учёта»: деньги фирмы: операции, расходы, поставщики, настройка (поток 1). Раздел «Локализации» — «Учёт». */
export const MGMT_MONEY_TEXTS = {
  'ma.account.phone': { ru: 'Кошелёк {phone}', section: 'Учёт' },
  'ma.account.cash': { ru: 'Наличные', section: 'Учёт' },
  'ma.account.owner': { ru: 'У владельца', section: 'Учёт' },
} as const satisfies Record<string, UiTextDefault>;
