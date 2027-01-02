import { NEWS_IMAGE_PATH } from '../news/markdown';
import { MENU_MODULE_IDS } from '../org/modules';
import type { Feature, PermissionId } from '../roles/permissions';
import type { KbArticleDef, KbScreenUi } from './catalog';
import type { KbAccess, KbProgramStep } from './program';
import { KB_READY_MODULES } from './ready';

/*
 * Статьи «Базы знаний» (ТЗ «Вкладка «Статьи»», прототип modules/kb.js: kbArts, kbArtOf, stripTags,
 * kbScreenHtml). Текст статьи в refDB — HTML из небольшого набора тегов; на экран он уходит не HTML, а
 * блоками (`KbBlock`): неизвестные теги отбрасываются, остаётся только текст — так содержимое из
 * Админки не сможет вставить на страницу разметку или сценарий.
 */

/** Кусок текста; `bold` — жирный (`<b>`). */
export interface KbInline {
  text: string;
  bold?: true;
  /**
   * Ссылка внутри платформы: статья `#art:id`, модуль `#mod:id` (вкладка — через точку) или настройка
   * функции `#feat:id` (прототип v229). Другие адреса пропускаются — остаётся текст.
   */
  link?: string;
}

/**
 * Пункт списка. Вложенные списки — плоско, по порядку статьи, с глубиной: так у ответа API нет
 * рекурсивной схемы; экран собирает вложенность обратно (пункты глубже предыдущего — его подсписок).
 */
export interface KbListItem {
  /** 0 — верхний список. */
  depth: number;
  /** Нумерованный список (`ol`). */
  ordered: boolean;
  inline: KbInline[];
}

export interface KbList {
  type: 'list';
  items: KbListItem[];
}

export type KbBlock =
  | { type: 'h4' | 'h5' | 'p' | 'quote'; inline: KbInline[] }
  | KbList
  /** Описание экрана модуля (`<kb-screen data-mod="…">`) — разворачивает `kbScreenBlocks`. */
  | { type: 'screen'; module: string }
  /**
   * Картинка, загруженная в Админке (задача 2.39, прототип kbArtEditDlg «Добавить картинку»): только
   * из хранилища — `/api/news/images/<id>`, как у новостей; другие адреса пропускаются.
   */
  | { type: 'image'; src: string; alt: string }
  /**
   * Видео платформы (`<kb-video data-id="…">`, решение заказчика 08.11.2026, прототип v79): кнопка
   * «▶ <название> · 3:25» открывает окно видео; видео нет или оно недоступно — экран кнопку не показывает.
   */
  | { type: 'video'; id: string }
  /**
   * «Уроки и видео» модуля (`<kb-learn data-mod="…">`, доработки 29.11.2026, блок 5; прототип v171
   * kbLearnHtml): шаги уроков модуля и его видеоинструкции — сами, из «Материалов».
   */
  | { type: 'learn'; module: string };

/** Ссылка внутри платформы в тексте статьи. */
export const KB_LINK = /^#(?:art:[\w-]+|feat:[\w-]+|mod:[\w-]+(?:\.[\w-]+)?)$/;

/** Код видео в `kb-video`: как код записи справочника. */
const VIDEO_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** Модули меню: описание экрана `kb-screen` — только у них. */
const MENU: ReadonlySet<string> = new Set(MENU_MODULE_IDS);

/** Адрес картинки статьи: загруженная в Админке (`/api/news/images/<id>`). */
// ОТКЛОНЕНИЕ: docs/deviations.md#Д-26
const IMAGE_SRC = new RegExp(`^${NEWS_IMAGE_PATH}[0-9a-f-]{36}$`);

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decode(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === '#') {
      const n =
        code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[code.toLowerCase()] ?? m;
  });
}

type Token =
  | { open: string; mod?: string; src?: string; alt?: string; id?: string; href?: string }
  | { close: string }
  | { text: string };

/** Значение атрибута тега в кавычках (`name="…"`), с разбором сущностей. */
const attr = (attrs: string, name: string): string | undefined => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`, 'i').exec(attrs);
  return m ? decode(m[1]!) : undefined;
};

function tokenize(html: string): Token[] {
  const out: Token[] = [];
  // `[^<>]*`: тег не содержит `<` — разбор линейный и на тексте `<a<a<a…` без `>`.
  const re = /<\s*(\/)?\s*([a-zA-Z][a-zA-Z0-9-]*)([^<>]*)>|([^<]+)|(<)/g;
  for (const m of html.matchAll(re)) {
    if (m[4] !== undefined || m[5] !== undefined) {
      out.push({ text: decode(m[4] ?? m[5]!) });
      continue;
    }
    const tag = m[2]!.toLowerCase();
    if (m[1]) out.push({ close: tag });
    else if (tag === 'img') {
      out.push({
        open: tag,
        src: attr(m[3] ?? '', 'src') ?? '',
        alt: attr(m[3] ?? '', 'alt') ?? '',
      });
    } else if (tag === 'a') {
      out.push({ open: tag, href: attr(m[3] ?? '', 'href') ?? '' });
    } else if (tag === 'kb-video') {
      out.push({ open: tag, id: attr(m[3] ?? '', 'data-id') ?? '' });
    } else {
      const mod = /data-mod\s*=\s*"([^"]*)"/.exec(m[3] ?? '')?.[1];
      out.push(mod === undefined ? { open: tag } : { open: tag, mod });
    }
  }
  return out;
}

const TEXT_BLOCKS: Readonly<Record<string, 'h4' | 'h5' | 'p' | 'quote'>> = {
  h4: 'h4',
  h5: 'h5',
  p: 'p',
  blockquote: 'quote',
};

/** Склеить соседние куски одного вида и убрать пустые. */
function tidy(inline: KbInline[]): KbInline[] {
  const out: KbInline[] = [];
  for (const part of inline) {
    if (!part.text) continue;
    const last = out[out.length - 1];
    if (last && !!last.bold === !!part.bold && last.link === part.link) last.text += part.text;
    else out.push({ ...part });
  }
  if (out.length) {
    out[0]!.text = out[0]!.text.trimStart();
    out[out.length - 1]!.text = out[out.length - 1]!.text.trimEnd();
  }
  return out.filter((p) => p.text);
}

/**
 * Статья по блокам: заголовки `h4`/`h5`, абзацы, цитаты, списки `ul`/`ol` (со вложенными списками),
 * жирный `b`/`strong`, ссылки внутри платформы (`KB_LINK`), описание экрана `kb-screen`, картинки `img` из хранилища и видео `kb-video`. Прочие теги не
 * попадают в ответ — только их текст.
 */
export function kbArticleBlocks(html: string): KbBlock[] {
  const blocks: KbBlock[] = [];
  /** Открытые списки: нумерованный ли каждый. */
  const lists: boolean[] = [];
  let list: KbList | null = null;
  let inline: KbInline[] | null = null;
  let textBlock: 'h4' | 'h5' | 'p' | 'quote' | null = null;
  let bold = 0;
  let link: string | null = null;

  const flushText = () => {
    if (inline && textBlock) {
      const parts = tidy(inline);
      if (parts.length) blocks.push({ type: textBlock, inline: parts });
    }
    inline = null;
    textBlock = null;
  };
  const flushItem = () => {
    if (list && lists.length && inline && !textBlock) {
      const parts = tidy(inline);
      if (parts.length) {
        list.items.push({
          depth: lists.length - 1,
          ordered: lists[lists.length - 1]!,
          inline: parts,
        });
      }
    }
    if (!textBlock) inline = null;
  };

  for (const token of tokenize(html)) {
    if ('text' in token) {
      if (!inline) {
        if (!token.text.trim()) continue;
        // Текст вне блока — отдельный абзац.
        if (!lists.length) textBlock = 'p';
        inline = [];
      }
      inline.push({
        text: token.text,
        ...(bold > 0 ? { bold: true as const } : {}),
        ...(link ? { link } : {}),
      });
      continue;
    }
    if ('open' in token) {
      const tag = token.open;
      if (tag === 'b' || tag === 'strong') bold++;
      else if (tag === 'a') link = token.href && KB_LINK.test(token.href) ? token.href : null;
      else if (tag === 'ul' || tag === 'ol') {
        flushText();
        flushItem();
        if (!lists.length) {
          list = { type: 'list', items: [] };
          blocks.push(list);
        }
        lists.push(tag === 'ol');
      } else if (tag === 'li') {
        flushItem();
        inline = [];
      } else if (Object.hasOwn(TEXT_BLOCKS, tag) && !lists.length) {
        flushText();
        textBlock = TEXT_BLOCKS[tag]!;
        inline = [];
      } else if (tag === 'kb-screen' && !lists.length) {
        flushText();
        // Описание экрана — только у модуля меню: ключ ищется в справочнике `kbUi`.
        if (token.mod && MENU.has(token.mod)) blocks.push({ type: 'screen', module: token.mod });
      } else if (tag === 'kb-learn' && !lists.length) {
        flushText();
        if (token.mod && MENU.has(token.mod)) blocks.push({ type: 'learn', module: token.mod });
      } else if (tag === 'kb-video' && !lists.length) {
        // ОТКЛОНЕНИЕ: docs/deviations.md#О-57 — у прототипа кнопка видео стоит прямо в строке абзаца.
        // Видео — отдельным блоком, как картинка; текст абзаца после него — новым абзацем.
        const block: 'h4' | 'h5' | 'p' | 'quote' | null = textBlock;
        flushText();
        if (token.id && VIDEO_ID.test(token.id)) blocks.push({ type: 'video', id: token.id });
        if (block) {
          textBlock = block;
          inline = [];
        }
      } else if (tag === 'img' && !lists.length) {
        // Картинка — отдельным блоком; текст абзаца после неё — новым абзацем.
        const block: 'h4' | 'h5' | 'p' | 'quote' | null = textBlock;
        flushText();
        if (token.src && IMAGE_SRC.test(token.src)) {
          blocks.push({ type: 'image', src: token.src, alt: token.alt ?? '' });
        }
        if (block) {
          textBlock = block;
          inline = [];
        }
      } else if (tag === 'br' && inline) {
        inline.push({ text: ' ' });
      }
      continue;
    }
    const tag = token.close;
    if (tag === 'b' || tag === 'strong') bold = Math.max(0, bold - 1);
    else if (tag === 'a') link = null;
    else if (tag === 'li') flushItem();
    else if ((tag === 'ul' || tag === 'ol') && lists.length) {
      flushItem();
      lists.pop();
    } else if (Object.hasOwn(TEXT_BLOCKS, tag) && !lists.length) flushText();
  }
  flushItem();
  flushText();
  return blocks;
}

/** Текст статьи без тегов, пробелы схлопнуты (прототип stripTags): по нему ищет поиск. */
export function kbArticleText(html: string): string {
  return decode(html.replace(/<[^<>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

/** Нижний регистр и «ё» = «е»: поиск не зависит от написания. */
const fold = (s: string) => s.toLowerCase().replace(/ё/g, 'е');

/** Подходит ли статья под поиск: название или текст содержат строку (прототип renderKB, «arts»). */
export function kbArticleMatches(article: { title: string; text: string }, q: string): boolean {
  const needle = fold(q.trim());
  return !needle || fold(`${article.title} ${article.text}`).includes(needle);
}

/**
 * Отрывок под названием статьи (прототип renderKB, snip): без поиска — первые 150 знаков; с поиском —
 * 60 знаков до найденного, само найденное (`mark`) и 90 после.
 */
export function kbArticleSnippet(
  text: string,
  q: string,
): { before: string; mark: string; after: string } {
  const needle = fold(q.trim());
  if (!needle) {
    return { before: text.slice(0, 150) + (text.length > 150 ? '…' : ''), mark: '', after: '' };
  }
  const k = fold(text).indexOf(needle);
  if (k < 0) return { before: text.slice(0, 150), mark: '', after: '' };
  const start = Math.max(0, k - 60);
  return {
    before: (start ? '…' : '') + text.slice(start, k),
    mark: text.slice(k, k + needle.length),
    after: `${text.slice(k + needle.length, k + needle.length + 90)}…`,
  };
}

/**
 * Видна ли статья (прототип kbArts): включена, для режима пользователя (организации или Админки),
 * модуль статьи — в меню пользователя и уже сделан, есть право и функция статьи. ТЗ: «Статьи о
 * модулях, недоступных пользователю по правам, не показываются».
 */
export function kbArticleVisible(article: KbArticleDef, access: KbAccess): boolean {
  if (article.active === false) return false;
  const aud = article.aud ?? 'all';
  if (aud !== 'all' && (aud === 'adm') !== access.admin) return false;
  if (article.mod && (!access.modules.has(article.mod) || !KB_READY_MODULES.has(article.mod))) {
    return false;
  }
  if (article.perm && !access.can(article.perm as PermissionId)) return false;
  return !article.feat || access.feature(article.feat as Feature);
}

/** Статья шага (прототип kbArtOf): своя статья шага, иначе статья его модуля; только видимые. */
export function kbStepArticle(
  step: KbProgramStep,
  articles: readonly KbArticleDef[],
): KbArticleDef | null {
  return (
    (step.def.art ? articles.find((a) => a.id === step.def.art) : undefined) ??
    (step.module ? articles.find((a) => a.mod === step.module) : undefined) ??
    null
  );
}

/** Строка описания экрана: что за элемент и за что отвечает. */
export interface KbScreenItem {
  /** `el` — элемент со своим названием, `plate` — плашка «…», `button` — кнопка «…». */
  kind: 'el' | 'plate' | 'button';
  name: string;
  text: string;
}

export interface KbScreenBlocks {
  /** Вкладка модуля → что на ней; названия и порядок вкладок даёт экран (по правам пользователя). */
  tabs: Record<string, string>;
  items: KbScreenItem[];
  forms: {
    title: string;
    text: string;
    fields: { name: string; required: boolean; text: string }[];
  }[];
}

/**
 * Описание экрана модуля для статьи (прототип kbScreenHtml): тексты вкладок, кнопки и элементы экрана,
 * формы и их поля — из справочника `kbUi`, того же, что у «Показать как».
 */
export function kbScreenBlocks(ui: KbScreenUi, module: string): KbScreenBlocks {
  const tabs: Record<string, string> = {};
  for (const [key, text] of Object.entries(ui.tabs ?? {})) {
    const [mod, tab] = key.split('.');
    if (mod === module && tab) tabs[tab] = text;
  }
  // Ключи — из текста статьи и справочника: только свои ключи словарей («constructor» — не модуль).
  const own = <T>(map: Record<string, T> | undefined, key: string): T | undefined =>
    map && Object.hasOwn(map, key) ? map[key] : undefined;
  const items = (own(ui.screens, module) ?? []).map((key): KbScreenItem => {
    const el = ui.els?.find((e) => e.id === key);
    if (el) return { kind: 'el', name: el.t, text: el.x ?? '' };
    const plate = own(ui.plates, key);
    if (plate !== undefined) return { kind: 'plate', name: key, text: plate };
    return { kind: 'button', name: key, text: own(ui.buttons, key) ?? own(ui.addItems, key) ?? '' };
  });
  const forms = (ui.artForms ?? [])
    .filter((f) => f.mod === module)
    .map((f) => ({
      title: f.t,
      text: f.x ?? '',
      fields: f.fields.map((key) => {
        const d = own(ui.fields, key) ?? {};
        return { name: d.n ?? key, required: d.req === true || d.req === 1, text: d.x ?? '' };
      }),
    }));
  return { tabs, items, forms };
}
