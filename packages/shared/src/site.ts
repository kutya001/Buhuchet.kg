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
  SITE_APPEAL_FIRM_MAX,
  SITE_APPEAL_KINDS,
  SITE_APPEAL_NAME_MAX,
  SITE_APPEAL_RESULTS,
  SITE_APPEAL_STATUSES,
  SITE_APPEAL_TG_PATTERN,
  SITE_ANIMATIONS,
  SITE_BACKGROUNDS,
  SITE_BLOCK_KINDS,
  SITE_BUTTON_KINDS,
  SITE_COMPLAINT_REASONS,
  SITE_FONTS,
  SITE_HEAD_BACKGROUNDS,
  SITE_HEIGHT_MAX,
  SITE_HEIGHT_MIN,
  SITE_ICONS,
  SITE_LIMITS,
  SITE_MESSAGE_MAX,
  SITE_MODES,
  SITE_OFF_REASON_MAX,
  SITE_PHOTO_SHAPES,
  SITE_PHOTOS_MAX,
  SITE_RESOLUTION_MAX,
  SITE_RADII,
  SITE_STYLES,
  SITE_WIDTH_MAX,
  SITE_WIDTH_MIN,
  siteSnapshotProblems,
} from '@buhuchet/domain';
import { z } from 'zod';
import { IsoDate, Uuid } from './common';
import { listPageSchema, ListExportParams, ListQueryParams, ListValuesQuery } from './list';

const IsoDateNullable = IsoDate.nullable();

/** Номер блока и кнопки — короткая строка из букв, цифр, «_» и «-» (прототип `siteNewId`). */
const SiteId = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const text = (max: number) => z.string().max(max);
/** NUL PostgreSQL не примет — это 400, а не 500. */
const noNul = (s: string) => !s.includes('\u0000');
// eslint-disable-next-line no-control-regex -- переводы строк, управляющие знаки и смена направления текста
const CONTROL = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;
/** Имя и фирма посетителя — одной строкой: они уходят в сообщение бота, абзац в нём не подделать. */
const oneLine = (s: string) => !CONTROL.test(s);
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

/* ═════════════ API сайта организации (этап 1 плана стенда) ═════════════ */

const Moment = z.string();

/** «Основное», которое сайт берёт сам: название, адрес страницы, телефон, почта, адрес, логотип. */
export const SiteOrgInfo = z.object({
  name: z.string(),
  slug: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  address: z.string().nullable(),
  head: z.string().nullable(),
  /** Метка версии логотипа (для адреса картинки); нет логотипа — null. */
  logo: z.string().nullable(),
  /** Включена «Страница контрагента по ссылке» — блок «Кабинет клиента» виден. */
  cppage: z.boolean(),
});
export type SiteOrgInfo = z.infer<typeof SiteOrgInfo>;

export const SitePhoto = z.object({
  id: Uuid,
  shape: z.enum(SITE_PHOTO_SHAPES),
  width: z.number().int(),
  height: z.number().int(),
});
export type SitePhoto = z.infer<typeof SitePhoto>;

export const SiteTemplate = z.object({
  code: z.string(),
  name: z.string(),
  description: z.string(),
  style: z.string(),
  theme: z.record(z.string(), z.unknown()),
  blocks: z.array(z.unknown()),
});
export type SiteTemplate = z.infer<typeof SiteTemplate>;

/** Действующий сотрудник для «Добавить из сотрудников»: только имя, должность и метка фото профиля. */
export const SiteTeamMember = z.object({
  id: Uuid,
  name: z.string(),
  role: z.string(),
  photo: z.string().nullable(),
});
export type SiteTeamMember = z.infer<typeof SiteTeamMember>;

export const SiteVersionItem = z.object({
  id: Uuid,
  publishedAt: Moment,
  by: z.string().nullable(),
  /** Шаблон и сколько видимых блоков — строка «Истории». */
  tpl: z.string(),
  blocks: z.number().int(),
});
export type SiteVersionItem = z.infer<typeof SiteVersionItem>;

/**
 * Видно ли сайт посетителю (прототип `siteState`): не опубликован, снят, скрыт (организация заблокирована или
 * подписка не оплачена больше 30 дней), виден без форм (первые 30 дней неоплаты или «Написать нам» выключен
 * администратором), виден.
 */
export const SITE_VISIBILITY = ['nopub', 'off', 'hidden', 'noforms', 'ok'] as const;
export type SiteVisibility = (typeof SITE_VISIBILITY)[number];

export const SiteState = z.object({
  /** Черновик (форма — `SiteSnapshot`; сервер отдаёт как хранит). */
  draft: z.record(z.string(), z.unknown()),
  published: z.record(z.string(), z.unknown()).nullable(),
  publishedAt: Moment.nullable(),
  searchOn: z.boolean(),
  rulesOk: z.boolean(),
  offReason: z.string().nullable(),
  offAt: Moment.nullable(),
  reviewAt: Moment.nullable(),
  writesOff: z.boolean(),
  recipients: z.array(Uuid).nullable(),
  /** Кто сейчас правит: чужая свежая блокировка — только просмотр. */
  lockedBy: z.string().nullable(),
  version: z.number().int(),
  /** Первый вход во вкладку — открыть окно выбора шаблона. */
  first: z.boolean(),
  visibility: z.enum(SITE_VISIBILITY),
  /** До какого дня виден без форм при неоплате (прототип `till`). */
  till: IsoDateNullable,
  versions: z.array(SiteVersionItem),
  photos: z.array(SitePhoto),
  /** Ролики, у которых обложка уже взята. */
  covers: z.array(z.string()),
  templates: z.array(SiteTemplate),
  team: z.array(SiteTeamMember),
  /** Кому могут приходить обращения: владельцы и сотрудники с правом «Работать с обращениями с сайта». */
  people: z.array(z.object({ id: Uuid, name: z.string(), owner: z.boolean(), tg: z.boolean() })),
  /** Просмотры сайта по дням за 30 дней, последний — сегодня (П6). */
  views: z.array(z.object({ day: IsoDate, n: z.number().int() })),
  org: SiteOrgInfo,
});
export type SiteState = z.infer<typeof SiteState>;

export const SiteVersionBody = z.object({ version: z.number().int().nonnegative() });
export const SiteDraftBody = z.object({
  version: z.number().int().nonnegative(),
  draft: SiteSnapshot,
});
export const SitePublishBody = z.object({
  version: z.number().int().nonnegative(),
  /** Галочка «Согласен с «Правилами размещения»» — нужна перед первой публикацией. */
  rules: z.boolean().optional(),
});
export const SiteSettingsBody = z.object({
  version: z.number().int().nonnegative(),
  searchOn: z.boolean(),
  /** Кому приходят обращения (П8): null — владельцам. */
  recipients: z.array(Uuid).max(200).nullable(),
});
/** События «Истории сайта» (прототип `siteHistDlg`). */
export const SITE_EVENTS = [
  'site_publish',
  'site_off',
  'site_on',
  'site_review',
  'site_complaint',
  'site_writes_off',
  'site_writes_on',
  'site_slug',
] as const;
export const SiteHistoryEvent = z.object({
  at: z.string(),
  action: z.enum(SITE_EVENTS),
  /** Причина снятия или жалобы (код), адрес у первой публикации, у смены адреса — день, до которого ведёт прежний. */
  reason: z.string().nullable(),
  /** Кто: сотрудник; null — администратор платформы, у жалобы — посетитель сайта. */
  by: z.string().nullable(),
  first: z.boolean(),
  /** Смена адреса: было → стало. */
  slug: z.object({ from: z.string(), to: z.string() }).nullable(),
});
export type SiteHistoryEvent = z.infer<typeof SiteHistoryEvent>;
export const SiteHistory = z.object({ events: z.array(SiteHistoryEvent) });
/** Ответ сохранения: новая версия строки сайта. */
export const SiteSaved = z.object({
  version: z.number().int(),
  /** После сохранения черновика — ролики, у которых обложка уже взята. */
  covers: z.array(z.string()).optional(),
});
export const SitePhotoQuery = z.object({
  shape: z.enum(SITE_PHOTO_SHAPES),
});

/* ═════════════ Сайт без входа (П2, П7) ═════════════ */

/** Опубликованная копия для посетителя: у карточек «Команды» нет номера сотрудника, есть «фото профиля есть». */
export const SitePublicPage = z.object({
  org: SiteOrgInfo.omit({ head: true }),
  snap: z.record(z.string(), z.unknown()),
  /** Первые 30 дней неоплаты — «Написать нам» и «Кабинет клиента» скрыты. */
  formsOff: z.boolean(),
  /** «Написать нам» выключил администратор платформы («Кабинет клиента» остаётся). */
  writesOff: z.boolean(),
  searchOn: z.boolean(),
  publishedAt: Moment,
  covers: z.array(z.string()),
  /** Форма каждого фото опубликованной копии: «О компании» показывает фото в его форме. */
  shapes: z.record(z.string(), z.enum(SITE_PHOTO_SHAPES)),
});
export type SitePublicPage = z.infer<typeof SitePublicPage>;

export const SiteComplaintBody = z.object({
  reason: z.enum(SITE_COMPLAINT_REASONS),
  text: z.string().trim().max(SITE_MESSAGE_MAX).refine(noNul),
  /** Поле-ловушка: человек его не видит и не заполняет. */
  website: z.string().max(200).optional(),
});

/**
 * «Написать нам» (П8): согласие на обработку данных обязательно; у вопроса обязателен текст. Телефон — «+» и
 * цифры с кодом страны (маску страны проверяет метод), Telegram можно не писать.
 */
export const SiteAppealBody = z
  .object({
    kind: z.enum(['lead', 'q']),
    name: z.string().trim().min(1).max(SITE_APPEAL_NAME_MAX).refine(oneLine),
    phone: z.string().regex(/^\+\d{4,15}$/),
    tg: z.union([z.literal(''), z.string().trim().regex(SITE_APPEAL_TG_PATTERN)]).optional(),
    firm: z.string().trim().max(SITE_APPEAL_FIRM_MAX).refine(oneLine).optional(),
    needs: z.array(text(SITE_LIMITS.short)).max(SITE_LIMITS.items).optional(),
    text: z.string().trim().max(SITE_MESSAGE_MAX).refine(noNul),
    consent: z.literal(true),
    /** Поле-ловушка: человек его не видит и не заполняет. */
    website: z.string().max(200).optional(),
  })
  .refine((b) => b.kind !== 'q' || b.text.length > 0, { path: ['text'], message: 'text' });
export type SiteAppealBody = z.infer<typeof SiteAppealBody>;

/** Куда переехал сайт с прежнего адреса (90 дней); не переезжал — null. */
export const SiteMovedInfo = z.object({ slug: z.string().nullable() });

/* ═════════════ «Контрагенты» → «Обращения с сайта» (П8, П9) ═════════════ */

const AppealKind = z.enum(SITE_APPEAL_KINDS);
const AppealStatus = z.enum(SITE_APPEAL_STATUSES);
const AppealResult = z.enum(SITE_APPEAL_RESULTS);

export const SiteAppealListQuery = ListQueryParams;
export const SiteAppealValuesQuery = ListValuesQuery;
export const SiteAppealExportQuery = ListExportParams;

export const SiteAppealItem = z.object({
  id: Uuid,
  kind: AppealKind,
  name: z.string(),
  firm: z.string().nullable(),
  phone: z.string().nullable(),
  /** Номер, как его показывает экран: «+996 555 100 200». */
  phoneText: z.string(),
  /** У сообщений контрагента — последнее сообщение переписки. */
  text: z.string(),
  /** Сколько повторов с того же телефона дописано сюда. */
  repeats: z.number().int(),
  status: AppealStatus,
  result: AppealResult.nullable(),
  responsible: z.string().nullable(),
  createdAt: Moment,
  version: z.number().int(),
});
export type SiteAppealItem = z.infer<typeof SiteAppealItem>;
export const SiteAppealList = listPageSchema(SiteAppealItem);
export type SiteAppealList = z.infer<typeof SiteAppealList>;

/** Плашки вкладки и счётчик у её названия. */
export const SiteAppealCounts = z.object({
  new: z.number().int(),
  work: z.number().int(),
  /** Сайт включён, но ещё не опубликован — подсказка, откуда придут заявки. */
  noSite: z.boolean(),
});
export type SiteAppealCounts = z.infer<typeof SiteAppealCounts>;

const AppealLink = z.object({ id: Uuid, name: z.string() });

/** Карточка обращения. */
export const SiteAppealCard = SiteAppealItem.extend({
  /** Имя, как его написал посетитель. */
  ownName: z.string(),
  tg: z.string().nullable(),
  needs: z.array(z.string()),
  note: z.string(),
  responsibleId: Uuid.nullable(),
  /** Контрагент, который написал со страницы. */
  contractor: AppealLink.nullable(),
  /** Контрагент, созданный из обращения (виден по области «Контрагентов»). */
  created: AppealLink.nullable(),
  more: z.array(
    z.object({
      at: Moment,
      kind: z.string(),
      text: z.string(),
      needs: z.array(z.string()),
      /** Как подписан повтор, если иначе, чем первое обращение: имя, фирма, Telegram; иначе — null. */
      by: z.string().nullable(),
    }),
  ),
  messages: z.array(
    z.object({
      id: Uuid,
      mine: z.boolean(),
      by: z.string().nullable(),
      text: z.string(),
      at: Moment,
    }),
  ),
  history: z.array(
    z.object({
      at: Moment,
      action: z.string(),
      by: z.string().nullable(),
      value: z.string().nullable(),
    }),
  ),
  /** WhatsApp с приветствием (шаблон `waSiteHello`; контрагенту — без текста). */
  whatsApp: z.string().nullable(),
  /** Имя в Telegram без «@» для ссылки t.me; не указано — null. */
  telegram: z.string().nullable(),
  /** Кого можно назначить ответственным — только владельцу. */
  staff: z.array(z.object({ id: Uuid, name: z.string() })),
});
export type SiteAppealCard = z.infer<typeof SiteAppealCard>;

export const SiteAppealVersionBody = z.object({ version: z.number().int().nonnegative() });
export const SiteAppealAssignBody = SiteAppealVersionBody.extend({ userId: Uuid });
export const SiteAppealCloseBody = SiteAppealVersionBody.extend({ result: AppealResult });
export const SiteAppealNoteBody = SiteAppealVersionBody.extend({
  note: z.string().trim().max(SITE_MESSAGE_MAX).refine(noNul),
});
export const SiteAppealReplyBody = SiteAppealVersionBody.extend({
  text: z.string().trim().min(1).max(SITE_MESSAGE_MAX).refine(noNul),
});
/** Ответ «Ответить»: карточка и ушло ли сообщение в Telegram контрагента. */
export const SiteAppealReplied = z.object({ card: SiteAppealCard, telegram: z.boolean() });

/* ═════════════ Админка → «Сайты организаций» ═════════════ */

export const AdminSiteItem = z.object({
  orgId: Uuid,
  name: z.string(),
  slug: z.string(),
  orgStatus: z.string(),
  publishedAt: Moment.nullable(),
  offReason: z.string().nullable(),
  offAt: Moment.nullable(),
  reviewAt: Moment.nullable(),
  writesOff: z.boolean(),
  siteOn: z.boolean(),
  paidUntil: z.string().nullable(),
  isDemo: z.boolean(),
  views30: z.number().int(),
  complaints: z.number().int(),
  complaintsNew: z.number().int(),
  appeals30: z.number().int(),
});
export type AdminSiteItem = z.infer<typeof AdminSiteItem>;

export const AdminSiteComplaint = z.object({
  id: Uuid,
  orgId: Uuid,
  orgName: z.string(),
  slug: z.string(),
  reason: z.string(),
  body: z.string(),
  status: z.string(),
  resolution: z.string().nullable(),
  createdAt: Moment,
  handledAt: Moment.nullable(),
});
export type AdminSiteComplaint = z.infer<typeof AdminSiteComplaint>;

export const AdminSites = z.object({
  sites: z.array(AdminSiteItem),
  complaints: z.array(AdminSiteComplaint),
  templates: z.array(
    SiteTemplate.extend({ active: z.boolean(), sort: z.number().int(), version: z.number().int() }),
  ),
});
export type AdminSites = z.infer<typeof AdminSites>;

export const AdminSiteOffBody = z.object({
  /** Причина снятия; null — «Разрешить публикацию». */
  reason: z.string().trim().min(1).max(SITE_OFF_REASON_MAX).nullable(),
});
/** «Выключить «Написать нам»» — true, «Включить» — false. */
export const AdminSiteWritesBody = z.object({ off: z.boolean() });
/** «Сменить адрес организации»: проверки — как в «Моя организация». */
export const AdminSiteSlugBody = z.object({ slug: z.string().trim().toLowerCase().max(64) });
export const AdminSiteComplaintDoneBody = z.object({
  resolution: z.string().trim().min(1).max(SITE_RESOLUTION_MAX),
});
export const AdminSiteTemplateBody = z.object({
  code: z.string().regex(/^[a-z0-9-]{1,40}$/),
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(200),
  style: z.enum(SITE_STYLES),
  theme: SiteTheme,
  blocks: z
    .array(
      z.union([
        z.enum(SITE_BLOCK_KINDS),
        z
          .object({
            k: z.enum(SITE_BLOCK_KINDS),
            w: z.number().int().min(SITE_WIDTH_MIN).max(SITE_WIDTH_MAX).optional(),
            bg: z.enum(SITE_BACKGROUNDS).optional(),
            h: z.number().int().min(0).max(SITE_HEIGHT_MAX).optional(),
          })
          .strict(),
      ]),
    )
    .min(2)
    .max(SITE_LIMITS.blocks),
  active: z.boolean(),
  sort: z.number().int().min(0).max(1000),
  /** Версия правимого шаблона; новый — null. */
  version: z.number().int().nonnegative().nullable(),
});
export type AdminSiteTemplateBody = z.infer<typeof AdminSiteTemplateBody>;
