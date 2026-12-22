/*
 * Сборка страницы сайта организации из снимка (доработки 20.12.2026, сайт П2–П6; прототип v212–v214
 * modules/site.js: siteBtnVal, siteBtnErr, siteBtnHref, siteBtnShown, siteMapBlock, siteMapAddr, siteGisUrl,
 * siteRouteUrl, sitePtOf, stMenu, stNum, siteAnimOf, siteModeOf, siteApplyTpl, siteSame, siteProblems).
 * Одни и те же правила для редактора, просмотра шаблона и страницы посетителя: адрес перехода кнопки
 * собирает платформа, организация вводит только номер, имя или ссылку; неверная ссылка на страницу не попадает.
 */
import {
  SITE_ANIMATIONS,
  SITE_FIXED_BLOCKS,
  SITE_LIMITS,
  SITE_MODES,
  siteButtonInput,
  siteMailOk,
  siteTelegramName,
  siteUrlProblem,
  siteYoutubeId,
  type SiteAnimation,
  type SiteBlockKind,
  type SiteButtonKind,
  type SiteUrlProblem,
} from './composition';
import { siteBlockNew, type SiteOrgSeed, type SiteTemplateSeed } from './draft';

/** Данные «Основного», которые сайт берёт сам: телефон и почта кнопок, адрес карты, название. */
export interface SiteOrgFacts extends SiteOrgSeed {
  /** Телефон организации как записан в «Основном» (цифры берутся из него). */
  phone: string | null;
  email: string | null;
  /** Юридический адрес — адрес блока «Карта», пока организация не заменила его своим. */
  address: string | null;
  /** Включена «Страница контрагента по ссылке» — виден блок «Кабинет клиента». */
  cppage: boolean;
}

/** Кнопка связи снимка (поля — как схема `SiteButton` в shared). */
export interface SiteButtonLike {
  id: string;
  k: SiteButtonKind;
  org?: boolean | undefined;
  v: string | null;
  cap: string;
  head: boolean;
  off?: boolean | undefined;
}

/** Блок снимка — общие поля, нужные правилам страницы; остальные поля читает разметка своего вида. */
export interface SiteBlockLike {
  id: string;
  k: SiteBlockKind;
  hide: boolean;
  title?: string;
  [field: string]: unknown;
}

export interface SitePoint {
  lat: number;
  lng: number;
}

export interface SiteSnapLike {
  tpl: string;
  theme: { mode?: string; anim?: string; style?: string | undefined } & Record<string, unknown>;
  blocks: SiteBlockLike[];
  btns: SiteButtonLike[];
  seo?: unknown;
}

/** Центр карты без точки — Бишкек (`SITE_CENTER`). */
export const SITE_MAP_CENTER: SitePoint = { lat: 42.8746, lng: 74.6122 };

/** Цифры номера: только цифры, с кодом страны. */
export const sitePhoneDigits = (value: string | null | undefined): string =>
  String(value ?? '').replace(/\D/g, '');

/**
 * Номер кнопки «Позвонить» и «WhatsApp» (прототип `phoneOk` по маске страны): у Кыргызстана (996) — 9 цифр
 * после кода, у других стран — от 10 до 15 цифр вместе с кодом (международный формат).
 */
export function sitePhoneOk(value: string | null | undefined): boolean {
  const d = sitePhoneDigits(value);
  if (d.startsWith('996')) return d.length === 12;
  return d.length >= 10 && d.length <= 15;
}

/** Значение кнопки: из «Основного» (телефон, почта) или своё (`siteBtnVal`). */
export function siteButtonValue(b: SiteButtonLike, org: SiteOrgFacts): string {
  if (b.org) return (b.k === 'mail' ? org.email : org.phone) ?? '';
  return b.v ?? '';
}

export type SiteButtonProblem = 'phone' | 'tg' | 'mail' | SiteUrlProblem;

/**
 * Что не так со значением кнопки (`siteBtnErr`); пусто у подставленной из «Основного» ошибкой не считается —
 * такая кнопка просто не показывается. «2ГИС» без ссылки берёт место из блока «Карта».
 */
export function siteButtonProblem(b: SiteButtonLike, org: SiteOrgFacts): SiteButtonProblem | null {
  const v = siteButtonValue(b, org);
  const input = siteButtonInput(b.k);
  if (input === 'phone') return b.org || sitePhoneOk(v) ? null : 'phone';
  if (input === 'tg') return siteTelegramName(v) ? null : 'tg';
  if (input === 'mail') return b.org || siteMailOk(v) ? null : 'mail';
  if (b.k === 'gis' && !v.trim()) return null;
  return siteUrlProblem(b.k, v);
}

/** Начало сообщения WhatsApp с сайта (шаблон `waSiteBtn`, по умолчанию). */
export const SITE_WA_TEXT = 'Здравствуйте! Пишу с вашего сайта.';

/**
 * Адрес перехода кнопки (`siteBtnHref`): tel:, wa.me с готовым началом, t.me, mailto:, 2ГИС из блока «Карта»,
 * ссылка https своего сайта. Пусто — кнопку не показывать: неверное значение на страницу не попадает.
 */
export function siteButtonHref(
  b: SiteButtonLike,
  snap: Pick<SiteSnapLike, 'blocks'>,
  org: SiteOrgFacts,
  waText: string = SITE_WA_TEXT,
): string {
  const v = siteButtonValue(b, org);
  const input = siteButtonInput(b.k);
  if (input === 'phone') {
    if (!sitePhoneOk(v)) return '';
    const d = sitePhoneDigits(v);
    return b.k === 'call'
      ? `tel:+${d}`
      : `https://wa.me/${d}${waText ? `?text=${encodeURIComponent(waText)}` : ''}`;
  }
  if (input === 'tg') {
    const name = siteTelegramName(v);
    return name ? `https://t.me/${name}` : '';
  }
  if (input === 'mail') return siteMailOk(v) ? `mailto:${v.trim()}` : '';
  if (b.k === 'gis' && !v.trim()) {
    const map = siteMapBlock(snap, org);
    return map ? siteGisUrl(map, org) : '';
  }
  return siteUrlProblem(b.k, v) ? '' : v.trim();
}

/** Кнопка видна на сайте: не скрыта и адрес перехода собран (`siteBtnShown`). */
export const siteButtonShown = (
  b: SiteButtonLike,
  snap: Pick<SiteSnapLike, 'blocks'>,
  org: SiteOrgFacts,
): boolean => !b.off && !!siteButtonHref(b, snap, org);

/** Кнопки «Шапки»: видимые с отметкой «В шапке», до трёх (v214). */
export const siteHeadButtons = (snap: SiteSnapLike, org: SiteOrgFacts): SiteButtonLike[] =>
  snap.btns
    .filter((b) => b.head && siteButtonShown(b, snap, org))
    .slice(0, SITE_LIMITS.headButtons);

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const point = (v: unknown): SitePoint | null => {
  if (!v || typeof v !== 'object') return null;
  const p = v as { lat?: unknown; lng?: unknown };
  return typeof p.lat === 'number' && typeof p.lng === 'number' ? { lat: p.lat, lng: p.lng } : null;
};

/** Адрес блока «Карта»: свой или юридический из «Основного» (`siteMapAddr`). */
export const siteMapAddress = (b: SiteBlockLike, org: SiteOrgFacts): string =>
  (b.own ? str(b.addr) : org.address) ?? '';

/** Первый видимый блок «Карта» с точкой, ссылкой 2ГИС или адресом (`siteMapBlock`). */
export function siteMapBlock(
  snap: Pick<SiteSnapLike, 'blocks'>,
  org: SiteOrgFacts,
): SiteBlockLike | null {
  return (
    snap.blocks.find(
      (b) => b.k === 'map' && !b.hide && (point(b.pt) || str(b.gis) || siteMapAddress(b, org)),
    ) ?? null
  );
}

/** Точка на карте блока: своя; у «Контактов» без своей — из блока «Карта» (`sitePtOf`). */
export function sitePointOf(
  snap: Pick<SiteSnapLike, 'blocks'>,
  b: SiteBlockLike | null,
): SitePoint | null {
  return point(b?.pt) ?? point(snap.blocks.find((x) => x.k === 'map' && point(x.pt))?.pt) ?? null;
}

const coord = (n: number) => n.toFixed(6);

/** Ссылка «Открыть в 2ГИС» (`siteGisUrl`): своя ссылка 2ГИС, точка или поиск по адресу. */
export function siteGisUrl(b: SiteBlockLike, org: SiteOrgFacts): string {
  const gis = str(b.gis);
  if (gis && !siteUrlProblem('gis', gis)) return gis.trim();
  const pt = point(b.pt);
  if (pt) return `https://2gis.kg/bishkek/geo/${coord(pt.lng)},${coord(pt.lat)}`;
  const addr = siteMapAddress(b, org);
  return addr ? `https://2gis.kg/bishkek/search/${encodeURIComponent(addr)}` : '';
}

/** Ссылка «Маршрут» (`siteRouteUrl`): маршрут до точки, без точки — как «Открыть в 2ГИС». */
export function siteRouteUrl(b: SiteBlockLike, org: SiteOrgFacts): string {
  const pt = point(b.pt);
  return pt
    ? `https://2gis.kg/bishkek/directions/points/%7C${coord(pt.lng)}%2C${coord(pt.lat)}`
    : siteGisUrl(b, org);
}

/** Блоки, которые можно отметить в меню шапки: с заголовком, кроме шапки, первого экрана и подвала. */
export const siteMenuCandidates = (snap: Pick<SiteSnapLike, 'blocks'>): SiteBlockLike[] =>
  snap.blocks.filter((b) => !['head', 'hero', 'foot'].includes(b.k) && !!str(b.title));

/**
 * Меню шапки (`stMenu`): отмеченные блоки (`mids` шапки), пока галочки не трогали — первые шесть видимых с
 * заголовком; скрытый блок в меню не попадает.
 */
export function siteMenu(snap: Pick<SiteSnapLike, 'blocks'>): SiteBlockLike[] {
  const head = snap.blocks.find((b) => b.k === 'head');
  const mids = Array.isArray(head?.mids) ? (head.mids as string[]) : null;
  const all = siteMenuCandidates(snap).filter((b) => !b.hide);
  return mids ? all.filter((b) => mids.includes(b.id)) : all.slice(0, 6);
}

/** Тема сайта: одна из четырёх; без темы — «Белая» (`siteModeOf`). */
export function siteModeOf(theme: SiteSnapLike['theme']): (typeof SITE_MODES)[number] {
  const m = theme.mode;
  return (SITE_MODES as readonly string[]).includes(m ?? '')
    ? (m as (typeof SITE_MODES)[number])
    : 'white';
}

/** Анимация блока: своя, иначе сайта, иначе «Выезд снизу» (`siteAnimOf`). */
export function siteAnimationOf(theme: SiteSnapLike['theme'], b?: SiteBlockLike): SiteAnimation {
  const a = str(b?.an) || str(theme.anim) || 'up';
  return (SITE_ANIMATIONS as readonly string[]).includes(a) ? (a as SiteAnimation) : 'up';
}

/** Число блока «Цифры» для счётчика: «150+» → 150 и хвост (`stNum`). */
export function siteStatNumber(s: string): { pre: string; n: number; post: string } | null {
  const m = /^(\D*)(\d(?:[\d\s]*\d)?)(.*)$/.exec(s);
  if (!m) return null;
  return { pre: m[1] ?? '', n: Number((m[2] ?? '').replace(/\s/g, '')), post: m[3] ?? '' };
}

const isFixed = (k: SiteBlockKind) => (SITE_FIXED_BLOCKS as readonly string[]).includes(k);

/**
 * Смена шаблона (`siteApplyTpl`, П5): состав, ширины и фоны блоков, тема и стиль — из шаблона; тексты и фото
 * остаются в первом блоке того же вида; блоки, которых в шаблоне нет, не удаляются, а скрываются и встают
 * перед «Подвалом». Кнопки связи и настройки поиска не меняются.
 */
export function siteApplyTemplate<S extends SiteSnapLike>(
  snap: S,
  tpl: SiteTemplateSeed,
  org: SiteOrgSeed,
  newId: () => string,
): S {
  const old = snap.blocks.map((b) => ({ ...b }));
  const used = new Set<string>();
  const out: SiteBlockLike[] = [];
  for (const spec of tpl.blocks) {
    const s = typeof spec === 'string' ? { k: spec } : spec;
    const found = old.find((b) => b.k === s.k && !used.has(b.id));
    const base: SiteBlockLike | null = found
      ? found
      : isKnownKind(s.k)
        ? (siteBlockNew(s.k, org, newId) as SiteBlockLike)
        : null;
    if (!base) continue;
    used.add(base.id);
    const fixed = isFixed(base.k);
    out.push({
      ...base,
      hide: false,
      w: fixed ? 12 : Math.min(12, Math.max(3, Math.round(s.w ?? 12))),
      bg: s.bg ?? '',
      h: s.h ?? 0,
      an: '',
    });
  }
  const foot = out.find((b) => b.k === 'foot');
  const rest = old.filter((b) => !used.has(b.id)).map((b) => ({ ...b, hide: true }));
  const blocks = foot ? [...out.filter((b) => b !== foot), ...rest, foot] : [...out, ...rest];
  return { ...snap, tpl: tpl.id, theme: { ...tpl.theme }, blocks };
}

function isKnownKind(k: string): k is SiteBlockKind {
  return [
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
  ].includes(k);
}

/** Черновик совпадает с опубликованной копией (`siteSame`): кнопка «Опубликовать изменения» не нужна. */
export function siteSame(a: unknown, b: unknown): boolean {
  if (!a || !b) return false;
  return stableJson(a) === stableJson(b);
}

function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}

/** Чего не хватает перед публикацией — строка окна проверки (`siteProblems`). */
export type SiteProblem =
  | { code: 'no_buttons' }
  | { code: 'button'; caption: string; problem: SiteButtonProblem }
  | { code: 'empty'; kind: SiteBlockKind }
  | { code: 'client_name' }
  | { code: 'map_address' }
  | { code: 'cab_off' };

const LIST_KINDS: readonly SiteBlockKind[] = [
  'adv',
  'reviews',
  'faq',
  'services',
  'prices',
  'team',
  'stats',
  'clients',
];

/**
 * Окно проверки перед «Опубликовать» (П3): нет кнопок связи, неверные кнопки, пустые блоки, карточка «Наших
 * клиентов» без названия, «Карта» без адреса, «Кабинет клиента» без «Страницы контрагента». Публикацию это
 * не запрещает: организация видит список и решает сама (как в прототипе).
 */
export function siteProblems(
  snap: SiteSnapLike,
  org: SiteOrgFacts,
  photoIds: ReadonlySet<string>,
  captionOf: (b: SiteButtonLike) => string,
): SiteProblem[] {
  const out: SiteProblem[] = [];
  if (!snap.btns.some((b) => siteButtonShown(b, snap, org))) out.push({ code: 'no_buttons' });
  for (const b of snap.btns) {
    const problem = b.off ? null : siteButtonProblem(b, org);
    if (problem) out.push({ code: 'button', caption: captionOf(b), problem });
  }
  for (const b of snap.blocks) {
    if (b.hide) continue;
    const items = Array.isArray(b.items) ? (b.items as Record<string, unknown>[]) : [];
    if (LIST_KINDS.includes(b.k) && !items.length) out.push({ code: 'empty', kind: b.k });
    if (b.k === 'clients' && items.some((x) => !str(x.name).trim()))
      out.push({ code: 'client_name' });
    if (b.k === 'gallery') {
      const photos = Array.isArray(b.photos) ? (b.photos as string[]) : [];
      if (!photos.some((id) => photoIds.has(id))) out.push({ code: 'empty', kind: 'gallery' });
    }
    if (b.k === 'video' && !items.some((x) => siteYoutubeId(str(x.url))))
      out.push({ code: 'empty', kind: 'video' });
    if (b.k === 'map' && !siteMapAddress(b, org)) out.push({ code: 'map_address' });
    if (b.k === 'cab' && !org.cppage) out.push({ code: 'cab_off' });
  }
  return out;
}

/** Все номера фото, на которые ссылается снимок: фото блоков, логотипы клиентов, галерея, превью ссылки. */
export function sitePhotoRefs(snap: SiteSnapLike): Set<string> {
  const ids = new Set<string>();
  const add = (v: unknown) => {
    if (typeof v === 'string' && v) ids.add(v);
  };
  for (const b of snap.blocks) {
    add(b.photo);
    if (Array.isArray(b.photos)) b.photos.forEach(add);
    if (Array.isArray(b.items))
      for (const x of b.items as Record<string, unknown>[]) {
        add(x.photo);
        add(x.logo);
      }
  }
  const seo = snap.seo as { img?: unknown } | undefined;
  add(seo?.img);
  return ids;
}

/** Длина описания для поиска и мессенджеров (прототип, «Настройки сайта»: поле «Описание» до 160 знаков). */
export const SITE_SEO_DESC_MAX = 160;

/**
 * Описание страницы для поиска и мессенджеров: своё из «Настроек сайта», а не задано — первый абзац сайта
 * (ТЗ, сайт П2: «не задала — берутся название организации и первый абзац»; прототип: «Не задано — первый
 * абзац сайта»). Первый абзац — текст первого видимого блока «Первый экран» или «О нас» до пустой строки,
 * пробелы схлопнуты, длиннее 160 знаков — обрезан по слову с «…». Нет такого текста — пусто.
 */
export function siteDescription(snap: Pick<SiteSnapLike, 'blocks' | 'seo'>): string {
  const own = (snap.seo as { desc?: unknown } | undefined)?.desc;
  if (typeof own === 'string' && own.trim()) return own.trim();
  for (const b of snap.blocks) {
    if (b.hide || (b.k !== 'hero' && b.k !== 'about') || typeof b.text !== 'string') continue;
    const first = b.text
      .split(/\n\s*\n/)
      .map((p) => p.replace(/\s+/g, ' ').trim())
      .find(Boolean);
    if (!first) continue;
    if (first.length <= SITE_SEO_DESC_MAX) return first;
    const cut = first.slice(0, SITE_SEO_DESC_MAX - 1);
    const space = cut.lastIndexOf(' ');
    return `${(space > SITE_SEO_DESC_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
  }
  return '';
}
