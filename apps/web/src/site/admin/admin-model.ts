import {
  addDays,
  formatDateRu,
  SITE_BLOCK_KINDS,
  SITE_COMPLAINT_REASONS,
  SITE_FIXED_BLOCKS,
  type IsoDate,
  type SiteBlockKind,
  type SiteComplaintReason,
  type Translate,
} from '@buhuchet/domain';
import type { AdminSiteItem, AdminSiteTemplateBody } from '@buhuchet/shared';

/** Блок шаблона в записи: вид или вид с раскладкой (ширина, фон, высота). */
export type AdminTemplateBlock = AdminSiteTemplateBody['blocks'][number];

/*
 * Модель вкладки «Сайты организаций» Админки (доработки 20.12.2026, сайт П5, П7; прототип admin/site-admin.js
 * `sadmRows`, `sadmTplDlg`): состояние сайта строкой списка и состав блоков шаблона. Без React — юнит-тесты.
 */

export type AdminSiteStateKey = 'pub' | 'sub30' | 'off' | 'review' | 'draft' | 'hidden' | 'blocked';

/**
 * Состояние сайта для столбца «Состояние» (`sadmRows().state`): снят администратором (ждёт ли проверки),
 * организация заблокирована, сайт не опубликован (или функция «Сайт» выключена), подписка не оплачена больше
 * 30 дней — скрыт, первые 30 дней после «Оплачено до» — «Виден 30 дней после окончания подписки» (прототип
 * `siteStateT.sub30`); иначе «Опубликован». Как `site_public` базы, без ожидающей оплаты, открывающей доступ.
 */
export function adminSiteState(x: AdminSiteItem, today: IsoDate): AdminSiteStateKey {
  if (x.offReason) return x.reviewAt ? 'review' : 'off';
  if (x.orgStatus !== 'active') return 'blocked';
  if (!x.publishedAt || !x.siteOn) return 'draft';
  if (!x.isDemo) {
    if (!(x.paidUntil && x.paidUntil >= addDays(today, -30))) return 'hidden';
    if (x.paidUntil < today) return 'sub30';
  }
  return 'pub';
}

/** Причина жалобы словами (`site.cmp.why.*`, как в окне «Пожаловаться»); незнакомый код — как есть. */
export function complaintReasonText(t: Translate, reason: string): string {
  return (SITE_COMPLAINT_REASONS as readonly string[]).includes(reason)
    ? t(`site.cmp.why.${reason as SiteComplaintReason}`)
    : reason;
}

/** «Смена адреса сайта: было → стало; старый адрес ведёт на новый до …»; `till` — последний день ISO. */
export function siteSlugText(
  t: Translate,
  slug: { from: string; to: string } | null,
  till: string | null,
): string {
  return t('site.ed.hist.e.slug', {
    from: slug?.from ?? '',
    to: slug?.to ?? '',
    till: till ? formatDateRu(till) : '',
  });
}

export const adminSiteTone = (s: AdminSiteStateKey) =>
  s === 'off' || s === 'review' ? 'bad' : s === 'pub' ? 'ok' : s === 'draft' ? 'plain' : 'caution';

/** Блоки, которые администратор отмечает в шаблоне: без шапки и подвала, «Видео» и «Карта» — сама организация. */
export const TEMPLATE_KINDS: readonly SiteBlockKind[] = SITE_BLOCK_KINDS.filter(
  (k) => !(SITE_FIXED_BLOCKS as readonly string[]).includes(k) && k !== 'video' && k !== 'map',
);

export const templateKind = (b: unknown): SiteBlockKind | null => {
  const k =
    typeof b === 'string' ? b : b && typeof b === 'object' ? (b as { k?: unknown }).k : null;
  return typeof k === 'string' && (SITE_BLOCK_KINDS as readonly string[]).includes(k)
    ? (k as SiteBlockKind)
    : null;
};

/**
 * Состав шаблона после правки (`sadmTplDlg`): «Шапка», отмеченные блоки в порядке плиток, «Подвал»; у уже
 * отмеченных сохраняется раскладка (ширина, фон, высота), новые — просто вид блока.
 */
export function templateBlocks(
  was: readonly unknown[],
  picked: readonly SiteBlockKind[],
): AdminTemplateBlock[] {
  const old = new Map<SiteBlockKind, AdminTemplateBlock>();
  for (const b of was) {
    const k = templateKind(b);
    if (k && !old.has(k)) old.set(k, b as AdminTemplateBlock);
  }
  const mid = TEMPLATE_KINDS.filter((k) => picked.includes(k)).map((k) => old.get(k) ?? k);
  return ['head', ...mid, 'foot'];
}

/** Ширина блока шаблона: из раскладки, иначе весь ряд. */
export const templateWidth = (b: unknown): number =>
  b && typeof b === 'object' && typeof (b as { w?: unknown }).w === 'number'
    ? (b as { w: number }).w
    : 12;

/** Код нового шаблона (схема `AdminSiteTemplateBody`: латиница, цифры, дефис, до 40 знаков). */
export const newTemplateCode = (now: number): string => `t${now.toString(36)}`;
