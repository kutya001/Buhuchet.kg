/*
 * Состав страницы сайта организации (доработки 20.12.2026, сайт П3–П5, замечания к v212 и v214; прототип
 * modules/site.js: SITE_BLOCKS, SITE_ONE, SITE_W, SITE_BGS, SITE_ANIMS, SITE_MODES, SITE_STYLES, SITE_ICONS,
 * SITE_BTN, siteUrlErr, siteTgName, siteYt, stRows). Этап 0 плана стенда v212–v214: перечни, пределы и
 * правила без экранов; конструктор и страница посетителя — этап 1. Всё, что вводит организация, на странице
 * выводится текстом; ссылка кнопки собирается только из проверенного значения (siteButtonHref).
 */
import { ORG_EMAIL_PATTERN } from '../org/profile';

/** Блоки страницы по порядку списка «Добавить блок» (прототип `SITE_BLOCKS`). */
export const SITE_BLOCK_KINDS = [
  'head',
  'hero',
  'about',
  'adv',
  'reviews',
  'faq',
  'services',
  'prices',
  'team',
  'clients',
  'gallery',
  'video',
  'map',
  'stats',
  'contacts',
  'write',
  'cab',
  'foot',
] as const;
export type SiteBlockKind = (typeof SITE_BLOCK_KINDS)[number];

/** «Шапка» всегда первая, «Подвал» — последний: их не двигают, не копируют и не удаляют (`SITE_FIXED`). */
export const SITE_FIXED_BLOCKS = ['head', 'foot'] as const satisfies readonly SiteBlockKind[];
/** Блоки, которые ставятся на страницу только по одному (замечания 20.12.2026 13:54, v214; `SITE_ONE`). */
export const SITE_ONE_BLOCKS = [
  'hero',
  'contacts',
  'write',
  'cab',
  'clients',
] as const satisfies readonly SiteBlockKind[];
/** Блоки со списком карточек (`SE_ITEMS`); «Видео» — свой список роликов. */
export const SITE_LIST_BLOCKS = [
  'adv',
  'reviews',
  'faq',
  'services',
  'prices',
  'team',
  'clients',
  'stats',
] as const satisfies readonly SiteBlockKind[];

/** Пределы (прототип v212–v214, по умолчанию). */
export const SITE_LIMITS = {
  /** Кнопок связи на сайте (`SITE_BTN_MAX`). */
  buttons: 12,
  /** Кнопок связи в шапке (`SITE_HEAD_BTN`, v214). */
  headButtons: 3,
  /** Роликов в блоке «Видео» (`SITE_VID_MAX`). */
  videos: 6,
  /** Карточек в блоке со списком (`SITE_ITEMS_MAX`); у «Наших клиентов» — 10 (`SITE_CLI_MAX`, v214 П7). */
  items: 20,
  clients: 10,
  /** Знаков в тексте блока (`SITE_TXT_MAX`); заголовок и короткие поля — 200, как правка прямо на странице. */
  text: 2000,
  short: 200,
  /** «Наши клиенты»: название — 60, описание — 160 знаков (v214 П7). */
  clientName: 60,
  clientText: 160,
  /** Надпись на кнопке шапки и первого экрана, подпись кнопки связи. */
  buttonText: 40,
  buttonCaption: 30,
  /** Часы работы в «Контактах». */
  hours: 120,
  /** Ссылка (кнопки связи, 2ГИС, ролик YouTube). */
  url: 300,
  /** Подпись ролика. */
  videoCaption: 120,
  /** Заголовок и описание для поиска и мессенджеров (окно «Настройки сайта»). */
  seoTitle: 70,
  seoText: 160,
  /** Блоков на странице. В прототипе предела нет; здесь — защита сервера (docs/deviations.md п. О-199). */
  blocks: 40,
} as const;

/**
 * Сетка из 12 колонок: ширины списка «Ширина» с подписями «Весь ряд», «3/4», «2/3», «1/2», «1/3», «1/4» (`SITE_W`);
 * ручкой на странице — любая от 3 до 12 колонок (ТЗ П3: «ширина 7 и 5 колонок»). В одном ряду до 4 блоков.
 */
export const SITE_WIDTHS = [12, 9, 8, 6, 4, 3] as const;
export const SITE_WIDTH_MIN = 3;
export const SITE_WIDTH_MAX = 12;
export type SiteWidth = number;
export const SITE_ROW_MAX = 4;
/** Высота блока: 0 — по содержимому, иначе 120–900 px (`SITE_H_MIN`, `SITE_H_MAX`). */
export const SITE_HEIGHT_MIN = 120;
export const SITE_HEIGHT_MAX = 900;

/** Фон блока: '' — авто, через ряд «мягкий» (`SITE_BGS`). */
export const SITE_BACKGROUNDS = ['', 'plain', 'soft', 'accent', 'grad', 'dark'] as const;
export type SiteBackground = (typeof SITE_BACKGROUNDS)[number];
/** Фон шапки (`SITE_HEAD_BGS`, v214). */
export const SITE_HEAD_BACKGROUNDS = ['', 'accent', 'dark'] as const;
/** Анимация появления (`SITE_ANIMS`); у блока '' — как у всего сайта. */
export const SITE_ANIMATIONS = ['none', 'fade', 'up', 'left', 'right', 'zoom', 'flip'] as const;
export type SiteAnimation = (typeof SITE_ANIMATIONS)[number];

/** Тема сайта: 4 режима (`SITE_MODES`), 15 стилей (`SITE_STYLES`), шрифт, скругление, акцентный цвет. */
export const SITE_MODES = ['light', 'white', 'dark', 'warm'] as const;
export const SITE_STYLES = [
  'std',
  'card',
  'team',
  'strict',
  'bright',
  'grad',
  'split',
  'glass',
  'mono',
  'soft',
  'bold',
  'mag',
  'tech',
  'warm',
  'corp',
] as const;
export const SITE_FONTS = ['inter', 'serif', 'strict', 'soft'] as const;
export const SITE_RADII = ['0', 'm', 'l'] as const;
export const SITE_ACCENTS = [
  '#2563eb',
  '#0f766e',
  '#16a34a',
  '#ea580c',
  '#dc2626',
  '#9333ea',
  '#0e7490',
  '#1f2937',
] as const;
/** Свой акцентный цвет — только «#rrggbb»: в стиль страницы попадает лишь проверенное значение. */
export const SITE_ACCENT_PATTERN = /^#[0-9a-f]{6}$/i;
/**
 * Тема по умолчанию — как у шаблона «Стандартный» и у окна нового шаблона Админки (`sadmTplDlg`); прототип
 * рисует страницу с этими же значениями, если в теме чего-то нет. Новый черновик без шаблонов в базе
 * получает её, чтобы его можно было сохранить.
 */
export const SITE_THEME_DEFAULT = {
  accent: '#2563eb',
  mode: 'white',
  font: 'inter',
  radius: 'm',
  anim: 'up',
} as const satisfies {
  accent: string;
  mode: (typeof SITE_MODES)[number];
  font: (typeof SITE_FONTS)[number];
  radius: (typeof SITE_RADII)[number];
  anim: SiteAnimation;
};

/** Значки заголовков и пунктов блоков — векторные значки программы (`SITE_ICONS`). */
export const SITE_ICONS = [
  'check',
  'star',
  'shield',
  'clock',
  'calendar',
  'wallet',
  'coins',
  'chart',
  'briefcase',
  'building',
  'landmark',
  'users',
  'user',
  'file',
  'folder',
  'book',
  'grad',
  'phone',
  'chat',
  'msg',
  'mail',
  'send',
  'pin',
  'globe',
  'key',
  'lock',
  'gift',
  'tag',
  'ok',
  'gauge',
  'layers',
  'home',
  'cloud',
  'refresh',
  'repeat',
  'history',
  'table',
  'cards',
  'matrix',
  'scale',
  'infinity',
  'help',
  'info',
  'bell',
  'image',
  'film',
  'play',
  'link',
  'edit',
  'clip',
  'task',
  'list',
  'sliders',
  'board',
  'heart',
  'zap',
] as const;
export type SiteIcon = (typeof SITE_ICONS)[number];

/** Кнопки связи (`SITE_BTN`): что вводит организация — номер, имя Telegram, почту или ссылку https. */
export const SITE_BUTTON_KINDS = [
  'call',
  'wa',
  'tg',
  'mail',
  'gis',
  'ig',
  'fb',
  'tt',
  'yt',
  'web',
] as const;
export type SiteButtonKind = (typeof SITE_BUTTON_KINDS)[number];
export type SiteButtonInput = 'phone' | 'tg' | 'mail' | 'url';

/** Ссылка кнопки — только на сайт своего вида (`SITE_BTN[k].host`); «Сайт» — любой адрес https. */
const URL_HOSTS: Partial<Record<SiteButtonKind, RegExp>> = {
  gis: /(^|\.)2gis\.(kg|ru|com|kz)$/,
  ig: /(^|\.)instagram\.com$/,
  fb: /(^|\.)(facebook\.com|fb\.com)$/,
  tt: /(^|\.)tiktok\.com$/,
  yt: /(^|\.)(youtube\.com|youtu\.be)$/,
};

export function siteButtonInput(kind: SiteButtonKind): SiteButtonInput {
  if (kind === 'call' || kind === 'wa') return 'phone';
  if (kind === 'tg') return 'tg';
  if (kind === 'mail') return 'mail';
  return 'url';
}

export type SiteUrlProblem = 'empty' | 'invalid' | 'not_https' | 'wrong_site';

/**
 * Ссылка кнопки или 2ГИС (`siteUrlErr`): только https, без логина, пароля и порта, имя сайта из букв,
 * цифр, точек и дефисов, у вида со своим сайтом — только он. «javascript:», «data:» и чужой сайт не проходят.
 */
export function siteUrlProblem(kind: SiteButtonKind, value: string): SiteUrlProblem | null {
  const s = value.trim();
  if (!s) return 'empty';
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return 'invalid';
  }
  if (url.protocol !== 'https:') return 'not_https';
  if (url.username || url.password || url.port) return 'invalid';
  const host = url.hostname.toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) return 'invalid';
  const allowed = URL_HOSTS[kind];
  if (allowed && !allowed.test(host)) return 'wrong_site';
  return null;
}

const TG_NAME = /^@?([A-Za-z][A-Za-z0-9_]{4,31})$/;

/** Имя Telegram из «@firma», «firma» или ссылки https://t.me/firma (`siteTgName`); не подошло — ''. */
export function siteTelegramName(value: string): string {
  const s = value.trim();
  const plain = TG_NAME.exec(s);
  if (plain?.[1]) return plain[1];
  try {
    const url = new URL(s);
    if (url.protocol === 'https:' && /^(t\.me|telegram\.me)$/.test(url.hostname)) {
      const inPath = TG_NAME.exec(url.pathname.replace(/^\/+|\/+$/g, ''));
      if (inPath?.[1]) return inPath[1];
    }
  } catch {
    // не ссылка — имени нет
  }
  return '';
}

/** Адрес почты кнопки — по тому же правилу, что почта организации (`SITE_MAIL_RE`). */
export function siteMailOk(value: string): boolean {
  return ORG_EMAIL_PATTERN.test(value.trim());
}

/**
 * Номер ролика YouTube из ссылки (`siteYt`): обычная, youtu.be, Shorts, встраивание, live; код вставки и
 * чужие сайты не принимаются. Ролик на странице собирает платформа по номеру — своей ссылки нет.
 */
export function siteYoutubeId(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return '';
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
  const host = url.hostname.toLowerCase().replace(/^(www\.|m\.|music\.)/, '');
  const ok = (id: string) => (/^[A-Za-z0-9_-]{11}$/.test(id) ? id : '');
  if (host === 'youtu.be') return ok(url.pathname.slice(1).split('/')[0] ?? '');
  if (host !== 'youtube.com' && host !== 'youtube-nocookie.com') return '';
  if (url.pathname === '/watch') return ok(url.searchParams.get('v') ?? '');
  const m = /^\/(shorts|embed|live|v)\/([^/?#]+)/.exec(url.pathname);
  return m?.[2] ? ok(m[2]) : '';
}

/** Встраивание ролика — режим YouTube без cookie, грузится только после нажатия посетителя. */
export const siteYoutubeEmbed = (id: string): string =>
  `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`;

/** Ширина блока в колонках: шапка и подвал — весь ряд, остальные — 3–12 (`stW`). */
export function siteBlockWidth(block: { k: SiteBlockKind; w?: number | undefined }): number {
  if ((SITE_FIXED_BLOCKS as readonly string[]).includes(block.k)) return 12;
  const w = Math.round(Number(block.w) || 12);
  return Math.min(12, Math.max(3, w));
}

/** Высота блока: 0 — по содержимому, иначе в пределах 120–900 px. */
export function siteBlockHeight(h: number | undefined): number {
  if (!h) return 0;
  return Math.min(SITE_HEIGHT_MAX, Math.max(SITE_HEIGHT_MIN, Math.round(h)));
}

export interface SiteRow<T> {
  /** Блок на весь ряд — свой ряд на всю ширину страницы. */
  full: boolean;
  blocks: T[];
}

/**
 * Ряды сетки (`stRows`): блоки идут подряд, пока сумма ширин ≤ 12 и в ряду не больше 4 блоков; блок шириной
 * 12 — свой ряд. На телефоне блоки ряда идут друг под другом (это делает разметка, не правило).
 */
export function siteRows<T extends { k: SiteBlockKind; w?: number | undefined }>(
  blocks: readonly T[],
): SiteRow<T>[] {
  const rows: SiteRow<T>[] = [];
  let cur: { row: SiteRow<T>; sum: number } | null = null;
  for (const b of blocks) {
    const w = siteBlockWidth(b);
    if (w >= 12) {
      rows.push({ full: true, blocks: [b] });
      cur = null;
      continue;
    }
    if (cur && cur.sum + w <= 12 && cur.row.blocks.length < SITE_ROW_MAX) {
      cur.row.blocks.push(b);
      cur.sum += w;
    } else {
      cur = { row: { full: false, blocks: [b] }, sum: w };
      rows.push(cur.row);
    }
  }
  return rows;
}

/** Предел карточек в блоке: «Наши клиенты» — 10, остальные — 20 (`siteItMax`). */
export const siteItemsMax = (kind: SiteBlockKind): number =>
  kind === 'clients' ? SITE_LIMITS.clients : SITE_LIMITS.items;

/** Блоки «по одному», которые стоят на странице больше одного раза (`siteOneHas`). */
export function siteOneDuplicates(blocks: readonly { k: SiteBlockKind }[]): SiteBlockKind[] {
  const seen = new Set<SiteBlockKind>();
  const dup = new Set<SiteBlockKind>();
  for (const b of blocks) {
    if (!(SITE_ONE_BLOCKS as readonly string[]).includes(b.k)) continue;
    if (seen.has(b.k)) dup.add(b.k);
    seen.add(b.k);
  }
  return [...dup];
}
