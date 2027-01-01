import type { RecurProblem } from './schedule';

/** Отказы «Платёжного календаря» и плана расходов: код ответа — `mgmt_plan_<причина>`. */
export type MgmtPlanRefusal =
  | RecurProblem
  | 'category'
  | 'supplier'
  | 'account'
  | 'limit'
  | 'time'
  | 'paid'
  | 'link'
  | 'changed'
  | 'past';

export const MGMT_PLAN_MESSAGES: Readonly<Record<MgmtPlanRefusal, string>> = {
  amount_required: 'Введите сумму или отметьте «Сумма примерная»',
  what_required: 'Выберите, что это',
  day_range: 'От 1 до 31',
  month_required: 'Выберите месяц',
  date_required: 'Укажите дату',
  before_start: 'Раньше начала учёта',
  until_before: 'Раньше первого раза',
  category: 'Такой статьи нет или она скрыта',
  supplier: 'Поставщик не найден',
  account: 'Счёт не найден',
  limit: 'Плановых платежей слишком много: удалите ненужные',
  time: 'Такого раза у планового платежа нет',
  paid: 'Этот раз уже оплачен',
  link: 'Операция не подходит: она удалена или уже повторяется в календаре',
  changed: 'План изменили, пока вы его заполняли. Обновите страницу',
  past: 'План меняется с начала учёта и не дальше года вперёд',
};
