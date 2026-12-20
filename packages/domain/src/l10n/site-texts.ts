import type { UiTextDefault } from './texts';

const S = 'Сайт организации';

/**
 * Тексты сайта организации (доработки 20.12.2026: «Сайт организации с конструктором и обращения через сайт»;
 * прототип v212 modules/site-public.js, site-editor.js, site-appeals.js). Этап 0 плана стенда —
 * «Страница не найдена» по адресу buhuchet.kg/<адрес>; конструктор и обращения — этапы 1–2.
 */
export const SITE_TEXTS = {
  'site.nf.title': { ru: 'Страница не найдена', section: S },
  'site.nf.text': { ru: 'Проверьте адрес страницы.', section: S },
} as const satisfies Record<string, UiTextDefault>;
