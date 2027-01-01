import type { UiTextDefault } from './texts';

const S = 'Учёт: календарь, долги, отчёты';

/**
 * Тексты «Платёжного календаря», «Долгов» и «Отчётов» модуля «Учёт» (доработки 01.01.2027, И4, И5, М1–М7;
 * прототип v229 modules/mgmt-plan.js, mgmt-main.js, mgmt-rep.js).
 */
export const MGMT_REPORTS_TEXTS = {
  // Виды строк
  'mar.g.fee': { ru: 'Обслуживание', section: S },
  'mar.g.svc': { ru: 'Разовые услуги', section: S },
  'mar.g.proj': { ru: 'Проекты', section: S },
  'mar.g.proj_paid': { ru: 'Проекты, по оплатам', section: S },
  'mar.mv.tr': { ru: 'Перевод между счетами', section: S },
  'mar.mv.own+': { ru: 'Вложил владелец', section: S },
  'mar.mv.own-': { ru: 'Забрал владелец', section: S },
  'mar.mv.loan+': { ru: 'Займ получен', section: S },
  'mar.mv.loan-': { ru: 'Займ возвращён', section: S },
  'mar.mv.inc': { ru: 'Прочий доход', section: S },
  'mar.other': { ru: 'Прочее', section: S },
  'mar.for_month': { ru: 'за {month}', section: S },
  'mar.estimate': { ru: 'примерно', section: S },
  'mar.move_fee': { ru: 'Комиссия за перевод', section: S },
  // Зарплата, взносы и налог в календаре
  'mar.pay.title': { ru: 'Зарплата за {month}', section: S },
  'mar.pay.approved': { ru: 'по утверждённой ведомости', section: S },
  'mar.pay.estimate': { ru: 'примерно: ведомость ещё не утверждена', section: S },
  'mar.paytax.soc': { ru: 'Взносы в Соцфонд за {month}', section: S },
  'mar.paytax.tax': { ru: 'Подоходный налог за {month}', section: S },
  'mar.paytax.soc_note': { ru: 'взносы', section: S },
  'mar.paytax.tax_note': { ru: 'налог', section: S },
  'mar.paytax.after_pay': { ru: 'когда выплатите зарплату', section: S },
  // Прибыль
  'mar.profit.pay': { ru: 'Зарплата по ведомости', section: S },
  'mar.profit.pay_sum': { ru: 'Зарплата, одной суммой', section: S },
  'mar.profit.intern': { ru: 'Стажёрские по ведомости', section: S },
  'mar.profit.paytax': { ru: 'Взносы и налог за счёт фирмы', section: S },
  // Долги
  'mar.debt.staff': { ru: 'Сотрудники, одной суммой', section: S },
  'mar.debt.no_supplier': { ru: 'Без поставщика', section: S },
  'mar.debt.socfund': { ru: 'Соцфонд', section: S },
  'mar.debt.tax_office': { ru: 'Налоговая служба', section: S },
  'mar.debt.fee_adv_note': { ru: 'заплатил вперёд за обслуживание', section: S },
  'mar.debt.sup_adv_note': { ru: 'заплатили вперёд', section: S },
  'mar.debt.expense_note': { ru: '{category}, {month}', section: S },
  'mar.debt.before_start': { ru: 'до начала учёта', section: S },
  'mar.debt.pay_over_note': { ru: 'за {month}, вычтется в следующем документе', section: S },
  'mar.debt.bonus_note': { ru: 'накоплено, не выдано', section: S },
  'mar.debt.loan_note': { ru: 'получено минус возвращено', section: S },
  'mar.debt.k.fee': { ru: 'Обслуживание', section: S },
  'mar.debt.k.svc': { ru: 'Разовые услуги', section: S },
  'mar.debt.k.proj': { ru: 'Проекты', section: S },
  'mar.debt.k.sup_adv': { ru: 'Аванс поставщику', section: S },
  'mar.debt.k.tax_over': { ru: 'Переплата налога и взносов', section: S },
  'mar.debt.k.pay_over': { ru: 'Переплата зарплаты', section: S },
  'mar.debt.k.sup': { ru: 'Поставщики', section: S },
  'mar.debt.k.pay': { ru: 'Зарплата', section: S },
  'mar.debt.k.paytax': { ru: 'Налог и взносы с зарплаты', section: S },
  'mar.debt.k.bonus': { ru: 'Бонусы', section: S },
  'mar.debt.k.fee_adv': { ru: 'Аванс клиента', section: S },
  'mar.debt.k.loan': { ru: 'Займы', section: S },
} as const satisfies Record<string, UiTextDefault>;
