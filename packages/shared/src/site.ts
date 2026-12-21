/*
 * Снимок страницы сайта организации (доработки 20.12.2026, сайт П3–П6; прототип v212–v214 modules/site.js:
 * siteBlockNew, siteSnapNew, siteBtnsNew, окно «Настройки сайта»). Одна схема для черновика, опубликованной
 * копии и версий (этап 0 плана стенда; методы API и экраны — этап 1). Ключи блоков и полей — как в прототипе:
 * снимок шаблона из справочника платформы и черновик продукта читаются одной функцией сборки страницы.
 *
 * Защита: лишних ключей нет (`strict`), длины и числа ограничены, значки, фоны и цвета — только из перечней.
 * Ссылки кнопок хранятся как ввела организация (неверная видна в окне проверки, как в прототипе), а на
 * страницу попадают только после проверки `siteUrlProblem` / `siteTelegramName` / `siteYoutubeId`.
 */
import {
  SITE_ACCENT_PATTERN,
  SITE_ANIMATIONS,
  SITE_BACKGROUNDS,
  SITE_BLOCK_KINDS,
  SITE_BUTTON_KINDS,
  SITE_FONTS,
  SITE_HEAD_BACKGROUNDS,
  SITE_HEIGHT_MAX,
  SITE_HEIGHT_MIN,
  SITE_ICONS,
  SITE_LIMITS,
  SITE_MODES,
  SITE_PHOTOS_MAX,
  SITE_RADII,
  SITE_STYLES,
  SITE_WIDTH_MAX,
  SITE_WIDTH_MIN,
  siteSnapshotProblems,
} from '@buhuchet/domain';
import { z } from 'zod';
import { Uuid } from './common';

/** Номер блока и кнопки — короткая строка из букв, цифр, «_» и «-» (прототип `siteNewId`). */
const SiteId = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const text = (max: number) => z.string().max(max);
const Short = text(SITE_LIMITS.short);
const Long = text(SITE_LIMITS.text);
/** Фото — номер записи полки «Фото сайта» (`org_site_photos`); нет фото — null. */
const PhotoRef = Uuid.nullable();
const Icon = z.enum(SITE_ICONS);
const IconOrNone = z.union([z.literal(''), Icon]);

export const SiteTheme = z
  .object({
    accent: z.string().regex(SITE_ACCENT_PATTERN),
    mode: z.enum(SITE_MODES),
    font: z.enum(SITE_FONTS),
    radius: z.enum(SITE_RADII),
    anim: z.enum(SITE_ANIMATIONS),
    /** Стиль приходит с шаблоном; в «Теме» его можно сменить, не меняя блоки. */
    style: z.enum(SITE_STYLES).optional(),
  })
  .strict();
export type SiteTheme = z.infer<typeof SiteTheme>;

/** «Внешний вид» блока: ширина из 12, высота (0 — авто), фон, анимация ('' — как у сайта), значок заголовка. */
const layout = {
  id: SiteId,
  hide: z.boolean(),
  /** Ширина в колонках из 12: списком или ручкой — любая от 3 до 12 (ТЗ П3). */
  w: z.number().int().min(SITE_WIDTH_MIN).max(SITE_WIDTH_MAX),
  h: z.union([z.literal(0), z.number().int().min(SITE_HEIGHT_MIN).max(SITE_HEIGHT_MAX)]),
  bg: z.enum(SITE_BACKGROUNDS),
  an: z.union([z.literal(''), z.enum(SITE_ANIMATIONS)]),
  ic: IconOrNone,
};
const titled = { ...layout, title: Short };
const items = <T extends z.ZodType>(item: T, max: number = SITE_LIMITS.items) =>
  z.array(item).max(max);
const block = <K extends string, S extends z.ZodRawShape>(k: K, shape: S) =>
  z.object({ k: z.literal(k), ...shape }).strict();

const Point = z
  .object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })
  .strict();

export const SiteBlock = z.discriminatedUnion('k', [
  block('head', {
    ...layout,
    bg: z.enum(SITE_HEAD_BACKGROUNDS),
    menu: z.boolean(),
    logo: z.boolean(),
    name: z.boolean(),
    cta: z.boolean(),
    ctaText: text(SITE_LIMITS.buttonText),
    /** Вид кнопок связи в шапке: значок или значок и подпись (на телефоне — всегда значки). */
    btnView: z.enum(['ico', 'txt']).optional(),
    sticky: z.boolean().optional(),
    /** Какие блоки в меню шапки; нет списка — первые шесть с заголовком (ТЗ ed370). */
    mids: z.array(SiteId).max(SITE_LIMITS.blocks).optional(),
  }),
  block('hero', {
    ...titled,
    text: Long,
    photo: PhotoRef,
    btn: z.enum(['write', 'call', 'none']),
    btnText: text(SITE_LIMITS.buttonText),
  }),
  block('about', { ...titled, text: Long, photo: PhotoRef }),
  block('adv', {
    ...titled,
    items: items(z.object({ t: Short, d: Long, ic: IconOrNone }).strict()),
  }),
  block('stats', {
    ...titled,
    items: items(z.object({ n: Short, t: Short, ic: IconOrNone }).strict()),
  }),
  block('reviews', {
    ...titled,
    items: items(z.object({ name: Short, text: Long }).strict()),
  }),
  block('faq', { ...titled, items: items(z.object({ q: Short, a: Long }).strict()) }),
  block('services', {
    ...titled,
    items: items(z.object({ name: Short, desc: Long, price: Short, ic: IconOrNone }).strict()),
  }),
  block('prices', {
    ...titled,
    items: items(z.object({ name: Short, price: Short }).strict()),
    note: Short,
  }),
  block('team', {
    ...titled,
    items: items(
      z
        .object({
          name: Short,
          role: Short,
          photo: PhotoRef,
          /** Карточка из «Сотрудников»: без своего фото берёт фото профиля, пока `profPh` не выключен (v214 П6). */
          emp: Uuid.optional(),
          profPh: z.boolean().optional(),
        })
        .strict(),
    ),
  }),
  block('clients', {
    ...titled,
    sub: Short,
    items: items(
      z
        .object({
          name: text(SITE_LIMITS.clientName),
          d: text(SITE_LIMITS.clientText),
          logo: PhotoRef,
        })
        .strict(),
      SITE_LIMITS.clients,
    ),
  }),
  block('gallery', { ...titled, photos: z.array(Uuid).max(SITE_PHOTOS_MAX) }),
  block('video', {
    ...titled,
    items: items(
      z.object({ url: text(SITE_LIMITS.url), cap: text(SITE_LIMITS.videoCaption) }).strict(),
      SITE_LIMITS.videos,
    ),
  }),
  block('map', {
    ...titled,
    own: z.boolean(),
    addr: Short,
    pt: Point.nullable(),
    gis: text(SITE_LIMITS.url),
  }),
  block('contacts', {
    ...titled,
    hours: text(SITE_LIMITS.hours),
    iconsOnly: z.boolean(),
    map: z.boolean(),
    pt: Point.nullable(),
  }),
  block('write', { ...titled, text: Long, lead: z.boolean(), q: z.boolean() }),
  block('cab', { ...titled, text: Long }),
  block('foot', { ...layout, icons: z.boolean(), text: Short }),
]);
export type SiteBlock = z.infer<typeof SiteBlock>;

/**
 * Кнопка связи: `org` — номер или почта из «Основного» (значение не хранится), иначе своё значение `v`
 * (номер — цифры с кодом страны, имя Telegram, почта или ссылка https); `head` — в шапке, `off` — скрыта.
 */
export const SiteButton = z
  .object({
    id: SiteId,
    k: z.enum(SITE_BUTTON_KINDS),
    org: z.boolean().optional(),
    v: text(SITE_LIMITS.url).nullable(),
    cap: text(SITE_LIMITS.buttonCaption),
    head: z.boolean(),
    off: z.boolean().optional(),
  })
  .strict();
export type SiteButton = z.infer<typeof SiteButton>;

/** Заголовок, описание и картинка для поиска и мессенджеров (окно «Настройки сайта»). */
export const SiteSeo = z
  .object({ title: text(SITE_LIMITS.seoTitle), desc: text(SITE_LIMITS.seoText), img: PhotoRef })
  .strict();
export type SiteSeo = z.infer<typeof SiteSeo>;

export const SiteSnapshot = z
  .object({
    /** Шаблон, с которого начат сайт (справочник платформы `site_templates`). */
    tpl: z.string().regex(/^[a-z0-9-]{1,40}$/),
    theme: SiteTheme,
    blocks: z.array(SiteBlock).min(2).max(SITE_LIMITS.blocks),
    btns: z.array(SiteButton).max(SITE_LIMITS.buttons),
    seo: SiteSeo,
  })
  .strict()
  .superRefine((snap, ctx) => {
    for (const problem of siteSnapshotProblems(snap)) {
      ctx.addIssue({ code: 'custom', message: problem, path: ['blocks'] });
    }
  });
export type SiteSnapshot = z.infer<typeof SiteSnapshot>;

/** Все виды блоков — для проверки, что схема знает каждый вид прототипа. */
export const SITE_SNAPSHOT_BLOCK_KINDS: readonly string[] = SITE_BLOCK_KINDS;
