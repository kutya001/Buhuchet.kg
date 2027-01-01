import { PAYROLL_MESSAGES } from '../mgmt/payroll/messages';
import type { UiTextDefault } from './texts';

const S = 'Учёт: зарплата';

const PAYROLL_ERR_TEXTS = Object.fromEntries(
  Object.entries(PAYROLL_MESSAGES).map(([code, ru]) => [`err.${code}`, { ru, section: 'Ошибки' }]),
) as { readonly [K in keyof typeof PAYROLL_MESSAGES as `err.${K}`]: UiTextDefault };

/** Тексты зарплаты фирмы (ТЗ «Доработки 01.01.2027», П5–П11; прототип modules/mgmt-*.js). */
export const MGMT_PAYROLL_TEXTS = {
  // «Как посчитано»
  'pay.line.salary': { ru: 'Оклад', section: S },
  'pay.line.intern': { ru: 'Стажёрские', section: S },
  'pay.line.fee': { ru: 'Процент от оплат за обслуживание', section: S },
  'pay.line.cp': { ru: 'Сумма за контрагента', section: S },
  'pay.line.rep': { ru: 'Сумма за сданный отчёт', section: S },
  'pay.line.rep_back': { ru: 'Возвращены на исправление', section: S },
  'pay.line.corr': { ru: 'Корректировка', section: S },
  'pay.line.prem': { ru: 'Премия', section: S },
  'pay.line.prem_less': { ru: 'Премия уменьшена', section: S },
  'pay.line.prem_floor': { ru: 'Премия не бывает меньше нуля', section: S },
  'pay.line.vac': { ru: 'Отпускные', section: S },
  'pay.line.sick': { ru: 'Больничный', section: S },
  'pay.line.comp': { ru: 'Компенсация отпуска', section: S },
  'pay.how.net': { ru: ' (на руки {amount})', section: S },
  'pay.how.rate': { ru: ' × ставка {rate}', section: S },
  'pay.how.full_month': { ru: ', отработан весь месяц: {days} раб. дн.', section: S },
  'pay.how.part_month': { ru: ' × {worked} из {days} рабочих дней по табелю', section: S },
  'pay.how.fee': { ru: '{percent} % от {amount}, оплат: {count}', section: S },
  'pay.how.cp.one': { ru: '{each} × {count} контрагент', section: S },
  'pay.how.cp.few': { ru: '{each} × {count} контрагента', section: S },
  'pay.how.cp.many': { ru: '{each} × {count} контрагентов', section: S },
  'pay.how.cp_part': { ru: ', за дни ответственности ({part} полного месяца)', section: S },
  'pay.how.rep.one': { ru: '{each} × {count} отчёт', section: S },
  'pay.how.rep.few': { ru: '{each} × {count} отчёта', section: S },
  'pay.how.rep.many': { ru: '{each} × {count} отчётов', section: S },
  'pay.how.rep_mixed': { ru: 'отчётов: {count}, у части видов своя сумма', section: S },
  'pay.how.rep_back': { ru: 'отчётов: {count}, оплачены в прошлых ведомостях', section: S },
  'pay.how.prem_floor': { ru: 'уменьшение больше премии не учитывается', section: S },
  'pay.how.vac': { ru: '{days} дн. × {amount} в день: {avg}', section: S },
  'pay.how.comp': { ru: '{days} дн. × {amount}: {avg}', section: S },
  'pay.how.sick': { ru: '{from}–{to}, сумму ввёл бухгалтер', section: S },
  'pay.how.avg_months': { ru: '{amount} за 3 месяца / 3 / 29,6', section: S },
  'pay.how.avg_manual': { ru: 'средний заработок {amount} введён вручную / 29,6', section: S },
  'pay.how.avg_salary': { ru: 'нет трёх месяцев учёта: взят оклад / 29,6', section: S },
  'pay.term.salary': { ru: 'оклад {amount}', section: S },
  'pay.term.salary_net': { ru: 'оклад {amount} на руки', section: S },
  'pay.term.fee': { ru: '{percent} % от оплат', section: S },
  'pay.term.cp': { ru: '{amount} за контрагента', section: S },
  'pay.term.rep': { ru: '{amount} за отчёт', section: S },
  'pay.term.only_premium': { ru: 'только премии', section: S },

  ...PAYROLL_ERR_TEXTS,
} as const satisfies Record<string, UiTextDefault>;
