import type { UiTextDefault } from './texts';

const E = 'Ошибки';

/**
 * Отказы данных для дашборда и страницы по ссылке (доработки 11.12.2026: дашборды в Витрине данных и
 * просмотр по ссылке, блок 1, пункты 3 и 7; блок 5, пункт 5; блок 8; этап 0; прототип v207
 * `modules/vitrina-links.js` `dlSubmit`). Подписи экранов — этапы 1 и 2.
 */
export const DATAMART_DASH_TEXTS = {
  'err.dm_dash_none': { ru: 'У шаблона нет дашборда', section: E },
  // Этап 2 (блоки 2 и 3): дашборд с полями не из столбцов шаблона, пустой при публикации (прототип `ddDesign`).
  'err.dm_dash_bad': {
    ru: 'Дашборд не сохранён: в нём есть поля, которых нет в шаблоне. Обновите страницу',
    section: E,
  },
  'err.dm_dash_empty': { ru: 'Добавьте хотя бы один элемент', section: E },
  'err.dm_dash_stale': {
    ru: 'Данные дашборда устарели. Нажмите «Обновить данные»',
    section: E,
  },
  'err.dm_link_rate': {
    ru: 'Ссылку открывают слишком часто. Попробуйте через минуту',
    section: E,
  },
  'err.dm_link_busy': {
    ru: 'Сейчас по ссылкам открывается много дашбордов. Попробуйте через минуту',
    section: E,
  },
  'err.dm_link_code_required': { ru: 'Введите код', section: E },
  'err.dm_link_name_required': { ru: 'Введите имя: оно попадёт в журнал', section: E },
  // Итог `gone` ввода кода (отозвана или истекла) — показывает страница этапа 1.
  'err.dm_link_gone': {
    ru: 'Ссылка больше не действует: попросите новую у того, кто её дал',
    section: E,
  },
  'err.dm_link_unavailable': {
    ru: 'Ссылка временно не работает. Обратитесь к тому, кто дал вам ссылку.',
    section: E,
  },
  // Этап 1: выдача и отзыв ссылки (блок 5, пункты 2–4; прототип v207 `dlNewDlg`, `dlRevoke`).
  // Учётная политика: «Дашборды по ссылке» у демо-организации не включаются (`dash_links_demo`).
  'err.dash_links_demo': { ru: 'В демо-версии ссылки не выдаются', section: E },
  'err.dm_link_demo': {
    ru: 'В демо-версии ссылки не выдаются: демо-организация открыта всем',
    section: E,
  },
  'err.dm_link_off': {
    ru: 'Сначала владелец включает «Дашборды по ссылке»: «Моя организация» → «Настройки»',
    section: E,
  },
  'err.dm_link_no_right': { ru: 'Нужно право «Выдавать ссылки на дашборды»', section: E },
  'err.dm_link_no_template': {
    ru: 'Нет шаблона с дашбордом, который вы видите с областью «Все контрагенты»',
    section: E,
  },
  'err.dm_link_no_template_cp': {
    ru: 'Нет шаблона с дашбордом и столбцом «Контрагент», который вы видите с областью «Все контрагенты»',
    section: E,
  },
  'err.dm_link_limit': {
    ru: 'Действующих ссылок уже {max}: отзовите ненужную во вкладке «Ссылки»',
    section: E,
  },
  'err.dm_link_title_required': { ru: 'Введите название', section: E },
  'err.dm_link_title_too_long': { ru: 'Название — не длиннее {max} знаков', section: E },
  'err.dm_link_term': { ru: 'Выберите срок: 7, 30, 90 или 180 дней', section: E },
  'err.dm_link_code_format': {
    ru: 'Ровно 4 знака: 2 цифры и 2 латинские буквы',
    section: E,
  },
  'err.dm_link_template': {
    ru: 'Шаблон недоступен: выберите другой',
    section: E,
  },
  'err.dm_link_cp_column': {
    ru: 'У шаблона нет столбца «Контрагент»: закрепить контрагента нельзя',
    section: E,
  },
  'err.dm_link_cp': { ru: 'Контрагент не найден или в архиве', section: E },
  'err.dm_link_issue_rate': {
    ru: 'Слишком много новых ссылок за час. Попробуйте позже',
    section: E,
  },
  'err.dm_link_not_found': { ru: 'Ссылка не найдена', section: E },
  'err.dm_link_dead': { ru: 'Ссылка уже отозвана или истекла', section: E },
  'err.dm_link_not_mine': {
    ru: '«Сообщать об открытиях» меняет только тот, кто выдал ссылку, пока она действует',
    section: E,
  },
} as const satisfies Record<string, UiTextDefault>;
