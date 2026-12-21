import {
  SITE_BLOCK_KINDS,
  SITE_FIXED_BLOCKS,
  SITE_LIMITS,
  siteApplyTemplate,
  siteButtonInput,
  siteButtonProblem,
  sitePhoneDigits,
  type SiteBlockKind,
  type SiteOrgFacts,
  type SiteProblem,
  type SiteTemplateBlock,
  type UiTextKey,
} from '@buhuchet/domain';
import type { SiteButton, SiteSnapshot, SiteTemplate } from '@buhuchet/shared';
import type { IconName } from '@buhuchet/ui';

/*
 * Модель конструктора сайта (доработки 20.12.2026, сайт П3–П6; прототип v212–v214 site-editor.js): значки и
 * подписи блоков, пути полей, пределы текста на странице, тексты ошибок кнопок и окна проверки. Без React:
 * правила проверяются юнит-тестами.
 */

type Translate = (key: UiTextKey, vars?: Record<string, string | number>) => string;

/** Значок блока в списке и на плитке «Добавить блок» (`SITE_BLOCKS`, третий элемент). */
export const BLOCK_ICONS: Record<SiteBlockKind, IconName> = {
  head: 'menu',
  hero: 'star',
  about: 'building',
  adv: 'check',
  reviews: 'chat',
  faq: 'help',
  services: 'briefcase',
  prices: 'coins',
  team: 'users',
  clients: 'building',
  gallery: 'image',
  video: 'film',
  map: 'pin',
  stats: 'chart',
  contacts: 'phone',
  write: 'send',
  cab: 'key',
  foot: 'layers',
};

export const isFixedKind = (k: SiteBlockKind): boolean =>
  (SITE_FIXED_BLOCKS as readonly string[]).includes(k);

/** Плитки «Добавить блок»: все виды, кроме шапки и подвала, в порядке прототипа. */
export const ADD_KINDS: readonly SiteBlockKind[] = SITE_BLOCK_KINDS.filter((k) => !isFixedKind(k));

export const blockName = (t: Translate, k: SiteBlockKind): string => t(`site.bl.${k}` as UiTextKey);

/** Значение поля блока по пути «items.2.name» (`stGet`). */
export function getPath(b: unknown, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>((a, k) => (a == null ? a : (a as Record<string, unknown>)[k]), b);
}

/** Записать поле блока по пути (`stSet`) — в уже скопированный блок. */
export function setPath(b: Record<string, unknown>, path: string, v: unknown): void {
  const keys = path.split('.');
  let cur: Record<string, unknown> | unknown[] = b;
  for (let i = 0; i < keys.length - 1; i++) {
    const next = (cur as Record<string, unknown>)[keys[i]!];
    if (next == null || typeof next !== 'object') return;
    cur = next as Record<string, unknown>;
  }
  (cur as Record<string, unknown>)[keys.at(-1)!] = v;
}

/**
 * Предел текста, который правят прямо на странице (`cv.oninput`): у «Наших клиентов» название — 60, описание —
 * 160; заголовок и короткие поля карточек — 200; длинный текст — 2 000.
 */
export function textMax(k: SiteBlockKind, path: string): number {
  if (k === 'clients' && /^items\.\d+\.name$/.test(path)) return SITE_LIMITS.clientName;
  if (k === 'clients' && /^items\.\d+\.d$/.test(path)) return SITE_LIMITS.clientText;
  if (k === 'hero' && path === 'btnText') return SITE_LIMITS.buttonText;
  if (k === 'foot' && path === 'text') return SITE_LIMITS.short;
  if (k === 'contacts' && path === 'hours') return SITE_LIMITS.hours;
  if (k === 'video' && /^items\.\d+\.cap$/.test(path)) return SITE_LIMITS.videoCaption;
  if (/^(title|sub|note|items\.\d+\.(t|n|name|q|role|price))$/.test(path)) return SITE_LIMITS.short;
  return SITE_LIMITS.text;
}

/** Номер нового блока или кнопки (`siteNewId`): буква и 10 случайных знаков base36. */
export function newSiteId(prefix = 'b'): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return prefix + [...bytes].map((x) => (x % 36).toString(36)).join('');
}

/** Шаг назад: не больше 40 снимков; серия одинаковых правок (набор текста в одном поле) — один шаг. */
export const UNDO_MAX = 40;
export const UNDO_SERIES_MS = 1500;

export interface UndoState {
  stack: string[];
  lastKey: string;
  lastAt: number;
}

/** Запомнить снимок до правки `key` (`seChange`): новая серия или прошло больше 1,5 секунды — новый шаг. */
export function pushUndo(u: UndoState, before: string, key: string, now: number): UndoState {
  const series = !!key && key === u.lastKey && now - u.lastAt <= UNDO_SERIES_MS;
  const stack = series ? u.stack : [...u.stack, before].slice(-UNDO_MAX);
  return { stack, lastKey: key, lastAt: now };
}

/** Черновик из ответа сервера: сервер хранит проверенный снимок, экран читает его как есть. */
export const snapOf = (v: Record<string, unknown>): SiteSnapshot => v as unknown as SiteSnapshot;

/** Смена шаблона в черновике: блоки и тема шаблона, стиль шаблона — в теме (как `siteApplyTpl` + `siteTpl().style`). */
export function applyTemplate(
  snap: SiteSnapshot,
  tpl: SiteTemplate,
  org: { name: string; head: string | null },
): SiteSnapshot {
  const next = siteApplyTemplate(
    snap as unknown as Parameters<typeof siteApplyTemplate>[0],
    {
      id: tpl.code,
      theme: tpl.theme,
      blocks: tpl.blocks as SiteTemplateBlock[],
    },
    org,
    () => newSiteId('b'),
  ) as unknown as SiteSnapshot;
  return { ...next, theme: { ...next.theme, style: tpl.style as SiteSnapshot['theme']['style'] } };
}

/** Ошибка кнопки связи под полем (`siteBtnErr`); null — всё верно. */
export function buttonError(b: SiteButton, org: SiteOrgFacts, t: Translate): string | null {
  const problem = siteButtonProblem(b, org);
  if (!problem) return null;
  if (problem === 'phone') {
    const d = sitePhoneDigits(b.v);
    return d.startsWith('996') || !d ? t('site.berr.phone', { n: 9 }) : t('site.berr.phone_any');
  }
  if (problem === 'tg' || problem === 'mail') return t(`site.berr.${problem}`);
  if (problem === 'empty' || problem === 'not_https') return t(`site.berr.${problem}`);
  return t(`site.berr.${b.k}` as UiTextKey);
}

/** Подпись кнопки связи: своя или по виду (`siteBtnCap`). */
export const buttonCaption = (b: Pick<SiteButton, 'k' | 'cap'>, t: Translate): string =>
  b.cap || t(`site.btn.${b.k}` as UiTextKey);

/** Подсказка поля значения кнопки по её виду. */
export function buttonPlaceholder(b: Pick<SiteButton, 'k'>, t: Translate): string {
  const input = siteButtonInput(b.k);
  if (input === 'tg') return t('site.ed.b.ph.tg');
  if (input === 'mail') return t('site.ed.b.ph.mail');
  if (b.k === 'gis') return t('site.ed.b.ph.gis');
  return t('site.ed.b.ph.url');
}

/** Строка окна проверки перед публикацией (`siteProblems`). */
export function problemText(p: SiteProblem, t: Translate, org: SiteOrgFacts): string {
  switch (p.code) {
    case 'no_buttons':
      return t('site.ed.pr.no_buttons');
    case 'button': {
      const why =
        p.problem === 'phone'
          ? t('site.berr.phone', { n: 9 })
          : p.problem === 'tg' || p.problem === 'mail'
            ? t(`site.berr.${p.problem}`)
            : p.problem === 'empty' || p.problem === 'not_https'
              ? t(`site.berr.${p.problem}`)
              : t('site.berr.web');
      void org;
      return t('site.ed.pr.button', { cap: p.caption, why });
    }
    case 'empty':
      return t('site.ed.pr.empty', { name: blockName(t, p.kind) });
    case 'client_name':
      return t('site.ed.pr.client_name');
    case 'map_address':
      return t('site.ed.pr.map_address');
    case 'cab_off':
      return t('site.ed.pr.cab_off');
  }
}

/** Ширина блока подписью: «Весь ряд», «1/2» или «7/12». */
export function widthLabel(w: number, t: Translate): string {
  return [12, 9, 8, 6, 4, 3].includes(w) ? t(`site.w.${w}` as UiTextKey) : t('site.w.n', { n: w });
}
