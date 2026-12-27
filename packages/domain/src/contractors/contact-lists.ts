import { diffDays, type IsoDate } from '../common/dates';

/*
 * Списки контактов и договоров контрагента (доработки 26.12.2026, П10; прототип modules/cp-lists.js): до 10
 * контактов, основной ровно один; до 20 договоров, действующий не больше одного. Телефон, контактное лицо,
 * номер и дата договора в карточке — зеркало основного контакта и действующего договора.
 */
export const CONTACTS_MAX = 10;
export const CONTRACTS_MAX = 20;
export const CONTACT_NAME_MAX = 200;
export const CONTACT_POSITION_MAX = 200;
export const CONTACT_EMAIL_MAX = 200;
/** За сколько дней до конца действующего договора напоминание и плашка (прототип `CPL_SOON`). */
export const CONTRACT_SOON_DAYS = 30;

export interface ContactFields {
  name: string;
  title: string;
  phone: string;
  email: string;
}

export interface ContractFields {
  no: string;
  signedOn: IsoDate | null;
  endsOn: IsoDate | null;
}

/** Ошибка окна: поле и код текста (`err.<код>`). */
export interface ListItemProblem<C extends string> {
  field: string;
  code: C;
}

export type ContactProblemCode = 'contact_name' | 'contact_email' | 'contact_phone_dup';
export type ContractProblemCode = 'contract_no' | 'contract_date' | 'contract_ends';

const EMAIL_RE = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;

/**
 * Окно «Контакт» → «Сохранить» (прототип `cplCtDlg`): имя обязательно (у прежнего контакта без имени —
 * нет), адрес почты похож на адрес, номер не повторяет другой контакт. Сам номер по коду страны проверяет
 * вызывающий (`phoneProblem`).
 */
export function contactProblem(
  v: ContactFields,
  others: readonly { phone: string }[],
  before: { name: string } | null,
): ListItemProblem<ContactProblemCode> | null {
  if (!v.name && (!before || before.name)) return { field: 'name', code: 'contact_name' };
  if (!v.name && !v.phone && !v.email) return { field: 'name', code: 'contact_name' };
  if (v.email && !EMAIL_RE.test(v.email)) return { field: 'email', code: 'contact_email' };
  if (v.phone && others.some((x) => x.phone === v.phone))
    return { field: 'phone', code: 'contact_phone_dup' };
  return null;
}

/** Окно «Договор» → «Сохранить» (прототип `cplDgDlg`): номер и дата обязательны, срок не раньше даты. */
export function contractProblem(
  v: ContractFields,
  before: { no: string; signedOn: string | null } | null,
): ListItemProblem<ContractProblemCode> | null {
  if (!v.no && (!before || before.no)) return { field: 'no', code: 'contract_no' };
  if (!v.signedOn && (!before || before.signedOn))
    return { field: 'signedOn', code: 'contract_date' };
  if (v.endsOn && v.signedOn && v.endsOn < v.signedOn)
    return { field: 'endsOn', code: 'contract_ends' };
  return null;
}

/** Договор заканчивается (или уже закончился): плашка списка и предупреждение карточки. */
export function contractEnding(endsOn: IsoDate | null, today: IsoDate): boolean {
  return !!endsOn && diffDays(endsOn, today) <= CONTRACT_SOON_DAYS;
}

/**
 * Какое напоминание о конце договора пора отправить: «30» — в окне последних 30 дней, «0» — в последний
 * день; null — рано или срок уже прошёл. Одно напоминание каждого вида держит ключ события.
 */
export function contractReminder(endsOn: IsoDate, today: IsoDate): '30' | '0' | null {
  const n = diffDays(endsOn, today);
  if (n < 0 || n > CONTRACT_SOON_DAYS) return null;
  return n === 0 ? '0' : '30';
}
