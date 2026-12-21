/*
 * Сайт организации (доработки 20.12.2026: «Сайт организации с конструктором и обращения через сайт», П1–П10;
 * прототип v212 modules/site.js, site-appeals.js, site-public.js): пределы и перечни, общие для базы, API и
 * экранов. Этап 0 (план стенда v212–v214) — таблицы и состав страницы; экраны — этапы 1–2.
 */

/** Фото на сайт — не больше 60 (П4; прототип `SITE_PH_MAX`); фото профиля в предел не входят. */
export const SITE_PHOTOS_MAX = 60;
/** Опубликованных версий хранится 10 (П6; прототип `SITE_VERS`). */
export const SITE_VERSIONS_KEPT = 10;
/** Блокировка правки снимается сама через 10 минут после последнего действия (П6, по прототипу v212). */
export const SITE_LOCK_MINUTES = 10;
/** Старый адрес 90 дней ведёт на новый и не отдаётся другой организации (П1). */
export const SITE_OLD_SLUG_DAYS = 90;
/** Текст обращения, сообщения и жалобы — до 1 000 знаков (П7, П8; прототип `SITE_MSG_MAX`). */
export const SITE_MESSAGE_MAX = 1000;
/** Электронная почта организации — до 80 знаков (по прототипу v212). */
export const ORG_EMAIL_MAX = 80;
/** Закрытые обращения хранятся 12 месяцев (ответ на вопрос плана; прототип `SAP_KEEP_DAYS`). */
export const SITE_APPEAL_KEEP_DAYS = 365;

/** Форма фото сайта: широкое, квадрат, портрет (П4; прототип `SITE_SHAPES`). */
export const SITE_PHOTO_SHAPES = ['wide', 'square', 'portrait'] as const;
export type SitePhotoShape = (typeof SITE_PHOTO_SHAPES)[number];

/** Вид обращения: заявка, вопрос, сообщение контрагента со страницы (прототип `SAP_KIND`). */
export const SITE_APPEAL_KINDS = ['lead', 'q', 'cp'] as const;
export type SiteAppealKind = (typeof SITE_APPEAL_KINDS)[number];

/** Статус обращения: «Новое» → «В работе» → «Закрыто» (П8; прототип `SAP_ST`). */
export const SITE_APPEAL_STATUSES = ['new', 'work', 'done'] as const;
export type SiteAppealStatus = (typeof SITE_APPEAL_STATUSES)[number];

/** Итог закрытого обращения (прототип `SAP_RES`). */
export const SITE_APPEAL_RESULTS = ['client', 'answered', 'refused', 'spam'] as const;
export type SiteAppealResult = (typeof SITE_APPEAL_RESULTS)[number];

/** Кто написал в переписке обращения: клиент (контрагент со страницы) или сотрудник. */
export const SITE_MESSAGE_AUTHORS = ['client', 'staff'] as const;
export type SiteMessageAuthor = (typeof SITE_MESSAGE_AUTHORS)[number];

/** Причина жалобы на сайт (П7; прототип `SITE_CMP_WHY`): ключ — в базе, подпись — из словаря. */
export const SITE_COMPLAINT_REASONS = [
  'impersonation',
  'fraud',
  'stolen',
  'illegal',
  'other',
] as const;
export type SiteComplaintReason = (typeof SITE_COMPLAINT_REASONS)[number];

/** Жалоба: новая или разобрана администратором платформы. */
export const SITE_COMPLAINT_STATUSES = ['new', 'done'] as const;
export type SiteComplaintStatus = (typeof SITE_COMPLAINT_STATUSES)[number];
