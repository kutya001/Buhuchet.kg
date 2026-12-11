import type { UiTextDefault } from './texts';

const E = 'Ошибки';

/**
 * Отказы данных для дашборда и страницы по ссылке (доработки 11.12.2026: дашборды в Витрине данных и
 * просмотр по ссылке, блок 1, пункты 3 и 7; блок 5, пункт 5; блок 8; этап 0; прототип v207
 * `modules/vitrina-links.js` `dlSubmit`). Подписи экранов — этапы 1 и 2.
 */
export const DATAMART_DASH_TEXTS = {
  'err.dm_dash_none': { ru: 'У шаблона нет дашборда', section: E },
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
} as const satisfies Record<string, UiTextDefault>;
