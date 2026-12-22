/*
 * Ответы API сайта организации (доработки 20.12.2026, сайт П3–П7; прототип v212–v214 site-editor.js,
 * site-public.js, admin/site-admin.js). Тексты — как в прототипе; подстановки `{name}`, `{n}` — `formatText`.
 */
import { SITE_LOCK_MINUTES, SITE_MESSAGE_MAX, SITE_PHOTOS_MAX } from './limits';

/** Фото сайта: не больше стольких загрузок в час на организацию (прототип `SITE_UP_HOUR`). */
export const SITE_PHOTO_UPLOADS_PER_HOUR = 30;
/** Исходник фото — до 10 МБ (проверяет браузер до обрезки, прототип `SITE_PH_MB`). */
export const SITE_PHOTO_SOURCE_MB = 10;
/** Готовое фото после обрезки: до 1 920 точек по ширине (портрет 3 : 4 — до 2 560 по высоте). */
export const SITE_PHOTO_WIDTH = 1920;
export const SITE_PHOTO_MAX_SIDE = 2560;
/** Готовое фото после обрезки в браузере — до 4 МБ телом запроса. */
export const SITE_PHOTO_MAX_BYTES = 4 * 1024 * 1024;
/** Обложка ролика YouTube — до 2 МБ, только JPEG. */
export const SITE_COVER_MAX_BYTES = 2 * 1024 * 1024;
/** Жалоба на сайт: не больше 3 в час с одного адреса (прототип `siteReportDlg`). */
export const SITE_COMPLAINTS_PER_HOUR = 3;
/**
 * Жалобы со всех адресов: не больше 10 в час на один сайт и 30 в час на все сайты (п. 11 правил защиты, п. О-56:
 * предел и с адреса, и со всех вместе) — поток жалоб с многих адресов не забьёт общую очередь Telegram
 * администраторов; при срабатывании — оповещение администратору платформы не чаще раза в час.
 */
export const SITE_COMPLAINTS_SITE_PER_HOUR = 10;
export const SITE_COMPLAINTS_ALL_PER_HOUR = 30;
/** Причина снятия с публикации — до 300 знаков (прототип `siteOffDlg`). */
export const SITE_OFF_REASON_MAX = 300;
/** Как разобрана жалоба — до 300 знаков. */
export const SITE_RESOLUTION_MAX = 300;

export const SITE_MESSAGES = {
  site_off: 'Сайт организации выключен в «Учётная политика» → «Функции»',
  site_none: 'Сайт ещё не создан: откройте вкладку «Сайт»',
  site_locked: `Страницу сейчас правит {name}. Вы можете только смотреть.`,
  site_removed: 'Сайт снят с публикации: сначала «Отправить на проверку»',
  site_rules: 'Нужно согласие с «Правилами размещения»',
  site_not_removed: 'Сайт не снят с публикации',
  site_review_sent: 'Сайт уже отправлен на проверку',
  site_no_published: 'Сайт ещё не публиковали',
  site_version_none: 'Такой версии уже нет',
  photo_max: `Не больше ${SITE_PHOTOS_MAX} фото на сайт`,
  photo_rate: `Не больше ${SITE_PHOTO_UPLOADS_PER_HOUR} загрузок в час: попробуйте позже`,
  photo_type: 'Только фото (JPG, PNG, WEBP)',
  photo_too_large: 'Фото больше 4 МБ после обрезки: выберите его заново',
  photo_side: `Фото больше ${SITE_PHOTO_MAX_SIDE} точек: выберите его заново`,
  photo_none: 'Такого фото нет',
  complaint_rate: 'Жалоба уже отправлена. Попробуйте позже.',
  complaint_text: `Текст — до ${SITE_MESSAGE_MAX} знаков`,
  appeal_rate: 'Слишком много обращений. Попробуйте позже',
  appeal_rate_phone: 'Слишком много обращений. Попробуйте позже или позвоните: {phone}',
  appeal_closed: 'Не удалось отправить. Проверьте подключение и попробуйте ещё раз',
  appeal_none: 'Нет доступа к этому обращению',
  appeal_state: 'Обращение уже закрыто или взято другим сотрудником',
  appeal_result: 'Такой итог здесь не подходит',
  appeal_owner: 'Назначить другого сотрудника может только владелец',
  appeal_person: 'У сотрудника нет права «Работать с обращениями с сайта»',
  appeals_off: 'Обращения с сайта выключены в «Учётная политика» → «Функции»',
  cp_message_rate: 'Не больше 10 сообщений в час. Попробуйте позже или позвоните бухгалтеру',
  recipients_person:
    'Получателем может быть владелец или сотрудник с правом «Работать с обращениями с сайта»',
  template_code: 'Шаблон с таким кодом уже есть или изменён другим пользователем',
} as const;
export type SiteMessageCode = keyof typeof SITE_MESSAGES;

/** Блокировка правки: держится, пока редактор открыт и сохраняет, и SITE_LOCK_MINUTES после последней правки. */
export const SITE_LOCK_MS = SITE_LOCK_MINUTES * 60_000;

/** Свободна ли правка для `userId`: никто не правит, правит он сам или чужая блокировка устарела. */
export function siteLockFree(
  lock: { user: string | null; at: Date | null },
  userId: string,
  now: Date,
): boolean {
  if (!lock.user || lock.user === userId || !lock.at) return true;
  return now.getTime() - lock.at.getTime() >= SITE_LOCK_MS;
}
