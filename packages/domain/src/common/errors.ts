import { monthClosedText, type MonthSection } from '../mgmt/constants';
import type { YearMonth } from './months';

/**
 * Запись изменили после того, как пользователь её открыл: его версия устарела, сохранять поверх
 * нельзя (ТЗ «Общие правила для всей платформы»). API отвечает 409 `record_changed`, интерфейс
 * показывает «Запись изменена другим пользователем» и перечитывает запись.
 */
export class RecordChangedError extends Error {
  readonly code = 'record_changed';

  constructor(
    readonly entity: string,
    readonly id: string,
    /** Версия записи в базе сейчас. */
    readonly currentVersion: number,
  ) {
    super(`Запись изменена другим пользователем: ${entity} ${id}, версия ${currentVersion}`);
    this.name = 'RecordChangedError';
  }
}

/**
 * Месяц закрыт документом «Учёт» → «Закрытие месяца» (или отчётом о списаниях бонусов): запись раздела за этот
 * месяц менять нельзя (доработки 01.01.2027, Н4, Н8). Бросает единственная проверка `assertMonthOpen`; API
 * отвечает 409 `mgmt_month_closed` с текстом ошибки и разделом; `month_closed` занят отчётом о списаниях. Бот и ИИ
 * показывают тот же текст.
 */
export class MonthClosedError extends Error {
  readonly code = 'mgmt_month_closed';

  constructor(
    readonly section: MonthSection,
    readonly month: YearMonth,
    text = monthClosedText(section, month),
  ) {
    super(text);
    this.name = 'MonthClosedError';
  }
}

/**
 * Записи нет — или она чужой организации и не видна (RLS): в обоих случаях ответ одинаковый,
 * чтобы не выдавать, что запись существует. API отвечает 404 `not_found`.
 */
export class RecordNotFoundError extends Error {
  readonly code = 'not_found';

  constructor(
    readonly entity: string,
    readonly id: string,
  ) {
    super(`Запись не найдена: ${entity} ${id}`);
    this.name = 'RecordNotFoundError';
  }
}

/**
 * Ключ повтора (аудит 06.12, Н-4 и Н-82): запись с этим ключом уже есть, но повтор не совпал с ней —
 * другой автор, контрагент или данные. API отвечает 409 `request_key_conflict`, не показывая найденную
 * запись: ключ не даёт узнать чужие данные.
 */
export class RequestKeyConflictError extends Error {
  readonly code = 'request_key_conflict';

  constructor() {
    super('Ключ повтора уже использован для другого запроса');
    this.name = 'RequestKeyConflictError';
  }
}
