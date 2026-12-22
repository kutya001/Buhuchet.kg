/*
 * Обращения с сайта и сообщения контрагентов (доработки 20.12.2026, сайт П8, П9; прототип v212
 * modules/site-appeals.js, site-public.js «Написать нам»): пределы, итоги, что посетителю можно отправить и
 * когда напоминать о «Новом». Обращение — человек пишет организации; «Заявки» Админки и «Мои запросы» — отдельные
 * списки.
 */
import { addDays, type IsoDate } from '../common/dates';
import type { PermissionId } from '../roles/permissions';
import type { SiteAppealKind, SiteAppealResult } from './limits';
import { nextWorkingDay, type ProductionCalendar } from '../platform-dicts/calendar';

/** Обращений в час с одного адреса (П8; прототип `SITE_AP_HOUR_IP`). */
export const SITE_APPEALS_IP_PER_HOUR = 3;
/** Обращений в час на один сайт со всех адресов (прототип `SITE_AP_HOUR_SITE`). */
export const SITE_APPEALS_SITE_PER_HOUR = 30;
/** Сообщений в час с одной страницы контрагента (П9; прототип `SITE_CPMSG_HOUR`). */
export const SITE_CP_MESSAGES_PER_HOUR = 10;
/** Сколько последних сообщений показывает раздел «Сообщения» страницы контрагента (прототип `pubMsgSec`). */
export const SITE_CP_MESSAGES_SHOWN = 20;
/** Поля формы «Написать нам» (прототип `siteFormDlg`). */
export const SITE_APPEAL_NAME_MAX = 80;
export const SITE_APPEAL_FIRM_MAX = 120;
export const SITE_APPEAL_TG_MAX = 40;
/** Имя в Telegram: 5–32 латинских буквы, цифры или «_», «@» можно не писать (прототип `SITE_TG_RE`). */
export const SITE_APPEAL_TG_PATTERN = /^@?[A-Za-z][A-Za-z0-9_]{4,31}$/;

/** Каким итогом закрывают: сообщение контрагента — только «Ответили» и «Отказ» (прототип `sapCloseDlg`). */
export const siteAppealResults = (kind: SiteAppealKind): readonly SiteAppealResult[] =>
  kind === 'cp' ? ['answered', 'refused'] : ['client', 'answered', 'refused', 'spam'];

/**
 * Видна ли вкладка «Обращения с сайта» (прототип `sapTabOn`): включён «Сайт организации» или «Страница
 * контрагента по ссылке» и есть право «Работать с обращениями с сайта».
 */
export const siteAppealsOn = (
  features: Readonly<{ site?: boolean; cppage?: boolean }>,
  can: (permission: PermissionId) => boolean,
): boolean => (features.site === true || features.cppage === true) && can('siteAppeals');

/**
 * Какие обращения принимает сайт: блок «Написать нам» показан и его кнопка включена (организация выбирает,
 * какие показывать, и может выключить блок целиком, П8).
 */
export function siteWriteKinds(snap: {
  blocks: readonly unknown[];
}): Exclude<SiteAppealKind, 'cp'>[] {
  const write = (
    snap.blocks as { k?: unknown; hide?: unknown; lead?: unknown; q?: unknown }[]
  ).find((b) => b.k === 'write' && b.hide !== true);
  if (!write) return [];
  return [
    ...(write.lead !== false ? (['lead'] as const) : []),
    ...(write.q !== false ? (['q'] as const) : []),
  ];
}

/** Галочки «Что нужно» заявки: названия услуг показанного блока «Услуги» (прототип `siteFormDlg`). */
export function siteServiceNames(snap: { blocks: readonly unknown[] }): string[] {
  const services = (snap.blocks as { k?: unknown; hide?: unknown; items?: unknown }[]).find(
    (b) => b.k === 'services' && b.hide !== true,
  );
  const items = Array.isArray(services?.items) ? (services.items as { name?: unknown }[]) : [];
  return items.flatMap((x) => (typeof x.name === 'string' && x.name.trim() ? [x.name.trim()] : []));
}

/**
 * Пора ли повторить уведомление об обращении «Новое» (П8: «дольше одного рабочего дня»; прототип
 * `sapRepeatTick`): прошёл рабочий день, следующий за днём обращения.
 */
export const siteAppealRepeatDue = (
  calendar: ProductionCalendar,
  createdDay: IsoDate,
  today: IsoDate,
): boolean => today > nextWorkingDay(calendar, addDays(createdDay, 1));

/** Имя для приветствия «Здравствуйте, <имя>!» — первое слово имени (прототип `a.name.split(' ')[0]`). */
export const siteAppealFirstName = (name: string): string => name.trim().split(/\s+/)[0] ?? '';

/**
 * Имя посетителя в сообщении бота и колокольчике: адреса сайтов, «@имя» и «/команда» не становятся ссылками
 * (Telegram делает ссылкой любой «слово.домен»). «С.Токтогулов» — «С. Токтогулов».
 */
export const siteAppealNoticeName = (name: string): string =>
  name
    .replace(/[@/\\]+/g, ' ')
    .replace(/\.(?=\S)/g, '. ')
    .replace(/\s+/g, ' ')
    .trim();

/** Как подписан повтор, если иначе, чем первое обращение: имя, фирма, Telegram; так же — null. */
export function siteAppealRepeatBy(
  first: { name: string; firm: string | null; tg: string | null },
  x: { name: string; firm?: string | null; tg?: string | null },
): string | null {
  const other = [
    x.name !== first.name && x.name,
    x.firm && x.firm !== first.firm && x.firm,
    x.tg && x.tg !== first.tg && x.tg,
  ].filter(Boolean);
  return other.length ? other.join(' · ') : null;
}

/** Telegram обращения без «@» для ссылки t.me; неверный — null. */
export const siteAppealTelegram = (tg: string | null | undefined): string | null =>
  tg && SITE_APPEAL_TG_PATTERN.test(tg) ? tg.replace(/^@/, '') : null;

/** Приветствие WhatsApp человеку, оставившему обращение (шаблон `waSiteHello`, по умолчанию). */
export const SITE_WA_HELLO =
  'Здравствуйте, {имя}! Это {организация}. Вы оставили обращение на нашем сайте.';
