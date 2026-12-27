import type { UiTextDefault } from './texts';

const M = 'Контрагенты';
const F = 'Контрагенты: форма';
const C = 'Контрагенты: карточка';
const H = 'Контрагенты: история';
const E = 'Сообщения';

/** «Перерегистрация (новый ИНН)» (доработки 26.12.2026, П6; прототип modules/rereg.js). */
export const CONTRACTOR_REREG_TEXTS = {
  'cp.menu.rereg': { ru: 'Перерегистрация (новый ИНН)', section: M },
  'cp.menu.rereg_sub': { ru: 'Новая карточка вместо старой', section: M },
  // ── Форма ──
  'rereg.sub': {
    ru: 'Введите ИНН, название, форму, УГНС и режим новой фирмы',
    section: F,
  },
  'rereg.start_hint': { ru: 'По месяцу из блока «Старая карточка»', section: F },
  'rereg.old': { ru: 'Старая карточка: {name}', section: F },
  'rereg.regdocs': { ru: 'Заполнить из свидетельства', section: F },
  'rereg.from': { ru: 'Обслуживать с месяца', section: F },
  'rereg.from_oneoff': { ru: 'Новая карточка с месяца', section: F },
  'rereg.from_hint': { ru: 'С этого месяца ведётся новая карточка', section: F },
  'rereg.till': { ru: 'Старая карточка обслуживается по месяц', section: F },
  'rereg.till_later': { ru: 'После этого месяца уйдёт в архив сама', section: F },
  'rereg.till_now': { ru: 'Уйдёт в архив сразу после сохранения', section: F },
  'rereg.reason': { ru: 'Причина', section: F },
  'rereg.reason_ph': { ru: 'Например: клиент сообщил о новом ИНН позже', section: F },
  'rereg.reason_hint': { ru: 'Обязательна: выбран прошлый месяц', section: F },
  'rereg.overlap': {
    ru: 'Месяцы пересекаются: за {months} плата начислится на обеих карточках.',
    section: F,
  },
  'rereg.chat': { ru: 'Перенести чат Telegram на новую карточку', section: F },
  'rereg.chat_hint': { ru: '{names}. В чат придёт сообщение с новой ссылкой', section: F },
  'rereg.impact': { ru: 'Что изменится у старой карточки', section: F },
  'rereg.impact_month': { ru: 'Укажите месяц', section: F },
  'rereg.i.last': { ru: 'Последний месяц обслуживания: {month}', section: F },
  'rereg.i.last_now': { ru: 'карточка сразу уйдёт в архив', section: F },
  'rereg.i.last_later': { ru: 'до этого карточка работает как обычно', section: F },
  'rereg.i.reports': {
    ru: 'Несданные отчёты останутся к сдаче на старой карточке: {n}',
    section: F,
  },
  'rereg.i.debt': {
    ru: 'Долг останется на ней: {amount}, принять его можно и из архива',
    section: F,
  },
  'rereg.i.advance': { ru: 'Аванс за обслуживание останется на ней: {amount}', section: F },
  'rereg.i.tax': {
    ru: 'Деньги на налоги останутся на ней: {amount}. Ими платят последние налоги, остаток возвращают клиенту',
    section: F,
  },
  'rereg.i.not_moved': {
    ru: 'Места учёта и договоры на новую карточку не переносятся',
    section: F,
  },
  'rereg.done': { ru: '{name}: карточка создана. {old}', section: F },
  'rereg.done_now': { ru: '{name} в архиве', section: F },
  'rereg.done_later': { ru: '{name} уйдёт в архив после {month}', section: F },
  // ── Карточка ──
  'rereg.plate': { ru: 'Перерегистрация: в архив после {month}', section: C },
  'rereg.next': { ru: 'Теперь', section: C },
  'rereg.previous': { ru: 'Раньше', section: C },
  'rereg.archived': { ru: '(в архиве)', section: C },
  'rereg.keep': { ru: 'Оставить в работе', section: C },
  'rereg.keep_title': { ru: 'Оставить старую карточку в работе?', section: C },
  'rereg.keep_text': {
    ru: '{name} не уйдёт в архив после {month} и займёт отдельное место в пакете. Плата будет начисляться на обеих карточках.',
    section: C,
  },
  'rereg.kept': { ru: 'Карточка останется в работе', section: C },
  'rereg.unarchived': { ru: 'Новая карточка этого контрагента: {name}', section: C },
  // ── История ──
  'rereg.hist.new': { ru: 'Перерегистрация: карточка создана вместо старой', section: H },
  'rereg.hist.old': {
    ru: 'Перерегистрация: создана новая карточка. Последний месяц обслуживания: {month}',
    section: H,
  },
  'rereg.hist.reason': { ru: 'Перерегистрация', section: H },
  'rereg.hist.kept': { ru: 'Перерегистрация: уход в архив отменён', section: H },
  'rereg.hist.chat_old': { ru: 'Чат Telegram перенесён на новую карточку: {names}', section: H },
  'rereg.hist.chat_new': { ru: 'Чат Telegram перенесён со старой карточки: {names}', section: H },
  'rereg.hist.new_card': { ru: 'новая карточка', section: H },
  // ── Отказы ──
  'err.rereg_waiting': {
    ru: 'Эту карточку саму создали перерегистрацией, и прежняя ещё не в архиве. Дождитесь её архива или отправьте её в архив',
    section: E,
  },
  'err.rereg_from_before': {
    ru: 'Не раньше начала обслуживания старой карточки: {month}',
    section: E,
  },
  'err.rereg_till_before': { ru: 'Не раньше начала обслуживания: {month}', section: E },
  'err.rereg_too_far': { ru: 'Не дальше года вперёд', section: E },
  'err.rereg_reason': { ru: 'Укажите причину: выбран прошлый месяц', section: E },
  'err.rereg_done': { ru: 'Уже перерегистрирован: {name}', section: E },
  'err.rereg_not_waiting': {
    ru: 'Старая карточка уже не ждёт архива. Обновите карточку',
    section: E,
  },
} as const satisfies Record<string, UiTextDefault>;
