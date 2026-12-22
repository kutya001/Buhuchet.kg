/*
 * Новый блок и новый черновик сайта по шаблону (доработки 20.12.2026, сайт П5; прототип v212–v214
 * modules/site.js: siteBlockNew, siteBtnsNew, siteTplSpec, siteTplLay, siteSnapNew). Тексты блоков — начальное
 * наполнение черновика (как демо-данные), их правит организация; подписи интерфейса — из словаря.
 * Этап 0 плана стенда: правило и проверка схемой; черновик создаёт сервер при включении функции — этап 1.
 */
import {
  SITE_BACKGROUNDS,
  SITE_BLOCK_KINDS,
  SITE_FIXED_BLOCKS,
  SITE_LIMITS,
  SITE_THEME_DEFAULT,
  SITE_WIDTH_MAX,
  SITE_WIDTH_MIN,
  siteItemsMax,
  siteOneDuplicates,
  type SiteBackground,
  type SiteBlockKind,
  type SiteWidth,
} from './composition';

/** Что подставляется в тексты нового блока из «Основного». */
export interface SiteOrgSeed {
  name: string;
  head: string | null;
}

/** Блок черновика: общие поля «Внешнего вида» и поля своего вида (форма — схема `SiteBlock` в shared). */
export type SiteBlockSeed = {
  id: string;
  k: SiteBlockKind;
  hide: boolean;
  w: SiteWidth;
  h: number;
  bg: SiteBackground;
  an: '';
  ic: '';
} & Record<string, unknown>;

/** Блок в шаблоне: код или `{k, w, bg, h}` — ширина из 12, фон, высота (прототип `siteTplSpec`). */
export type SiteTemplateBlock = string | { k: string; w?: number; bg?: string; h?: number };

export interface SiteTemplateSeed {
  id: string;
  theme: Record<string, unknown>;
  blocks: readonly SiteTemplateBlock[];
}

const DEFAULT_NAME = 'Наша фирма';

function blockFields(k: SiteBlockKind, org: SiteOrgSeed): Record<string, unknown> {
  const nm = org.name || DEFAULT_NAME;
  switch (k) {
    case 'head':
      return {
        menu: true,
        logo: true,
        name: true,
        cta: false,
        ctaText: 'Оставить заявку',
        btnView: 'ico',
        sticky: true,
      };
    case 'hero':
      return {
        title: nm,
        text: 'Ведём учёт и сдаём отчёты за вас: налоги, Соцфонд и статистика — вовремя и без штрафов.',
        photo: null,
        btn: 'write',
        btnText: 'Оставить заявку',
      };
    case 'about':
      return {
        title: 'О компании',
        text: `${nm} — бухгалтерская фирма. Ведём учёт ОсОО и ИП, сдаём отчёты в налоговую, Соцфонд и Нацстатком.${org.head ? ` Руководитель — ${org.head}.` : ''}`,
        photo: null,
      };
    case 'adv':
      return {
        title: 'Почему мы',
        items: [
          { t: 'Сдаём вовремя', d: 'Следим за сроками каждого отчёта', ic: 'clock' },
          { t: 'Без штрафов', d: 'Проверяем суммы до отправки', ic: 'shield' },
          { t: 'Всё онлайн', d: 'Отчёты, файлы и оплаты на вашей странице', ic: 'cloud' },
        ],
      };
    case 'stats':
      return {
        title: 'В цифрах',
        items: [
          { n: '100+', t: 'клиентов на обслуживании', ic: 'users' },
          { n: '10', t: 'лет работаем', ic: 'calendar' },
          { n: '0', t: 'штрафов по нашей вине', ic: 'shield' },
        ],
      };
    case 'reviews':
      return {
        title: 'Отзывы клиентов',
        items: [{ name: 'Имя клиента', text: 'Здесь будет отзыв вашего клиента.' }],
      };
    case 'faq':
      return {
        title: 'Вопросы и ответы',
        items: [
          {
            q: 'Сколько стоит обслуживание?',
            a: 'Зависит от налогового режима и числа сотрудников. Оставьте заявку — посчитаем.',
          },
          {
            q: 'Можно перейти к вам в середине года?',
            a: 'Да. Примем дела и проверим прошлые отчёты.',
          },
        ],
      };
    case 'services':
      return {
        title: 'Услуги',
        items: [
          {
            name: 'Бухгалтерское обслуживание',
            desc: 'Учёт, отчёты в налоговую, Соцфонд и Нацстатком',
            price: '',
            ic: 'book',
          },
          {
            name: 'Регистрация ОсОО и ИП',
            desc: 'Документы и постановка на учёт',
            price: '',
            ic: 'file',
          },
          {
            name: 'Восстановление учёта',
            desc: 'Наведём порядок в прошлых периодах',
            price: '',
            ic: 'refresh',
          },
        ],
      };
    case 'prices':
      return {
        title: 'Цены',
        items: [
          { name: 'ИП на едином налоге', price: 'от 2 000 сом в месяц' },
          { name: 'ОсОО на общем режиме', price: 'от 8 000 сом в месяц' },
        ],
        note: 'Точная цена — после разговора',
      };
    case 'clients':
      return {
        title: 'Наши клиенты',
        sub: 'У нас обслуживаются',
        items: [{ name: 'Название клиента', d: 'Чем занимается, сколько лет с нами', logo: null }],
      };
    case 'team':
      return {
        title: 'Команда',
        items: [{ name: org.head || 'Имя и фамилия', role: 'Руководитель', photo: null }],
      };
    case 'gallery':
      return { title: 'Фотогалерея', photos: [] };
    case 'video':
      return { title: 'Видео', items: [] };
    case 'map':
      return { title: 'Как нас найти', own: false, addr: '', pt: null, gis: '' };
    case 'contacts':
      return {
        title: 'Контакты',
        hours: 'Пн–Пт, 9:00–18:00',
        iconsOnly: false,
        map: true,
        pt: null,
      };
    case 'write':
      return {
        title: 'Написать нам',
        text: 'Оставьте заявку или задайте вопрос — ответим в рабочее время.',
        lead: true,
        q: true,
      };
    case 'cab':
      return {
        title: 'Кабинет клиента',
        text: 'Вы уже наш клиент? Откройте свою страницу: отчёты, оплаты и файлы.',
      };
    case 'foot':
      return { icons: true, text: '' };
  }
}

/** Новый блок вида `k` с текстами по умолчанию (прототип `siteBlockNew`). */
export function siteBlockNew(
  k: SiteBlockKind,
  org: SiteOrgSeed,
  newId: () => string,
): SiteBlockSeed {
  return {
    id: newId(),
    k,
    hide: false,
    w: 12,
    h: 0,
    bg: '',
    an: '',
    ic: '',
    ...blockFields(k, org),
  };
}

/** Кнопки нового черновика: «Позвонить» (в шапке) и «Почта» из «Основного» (прототип `siteBtnsNew`). */
export function siteButtonsNew(newId: () => string) {
  return [
    { id: newId(), k: 'call' as const, org: true, v: null, cap: '', head: true },
    { id: newId(), k: 'mail' as const, org: true, v: '', cap: '', head: false },
  ];
}

const isKind = (k: string): k is SiteBlockKind =>
  (SITE_BLOCK_KINDS as readonly string[]).includes(k);
const widthOf = (w: number | undefined): SiteWidth =>
  Math.min(SITE_WIDTH_MAX, Math.max(SITE_WIDTH_MIN, Math.round(w ?? SITE_WIDTH_MAX)));
const bgOf = (bg: string | undefined): SiteBackground =>
  (SITE_BACKGROUNDS as readonly string[]).includes(bg ?? '') ? ((bg ?? '') as SiteBackground) : '';

/**
 * Черновик по шаблону (прототип `siteSnapNew`): тема и блоки шаблона с текстами по умолчанию, две кнопки связи,
 * пустые настройки поиска. Неизвестный код блока в шаблоне пропускается: шаблон правит администратор.
 */
export function siteSnapNew(tpl: SiteTemplateSeed, org: SiteOrgSeed, newId: () => string) {
  const blocks: SiteBlockSeed[] = [];
  for (const spec of tpl.blocks) {
    const s = typeof spec === 'string' ? { k: spec } : spec;
    if (!isKind(s.k)) continue;
    const b = siteBlockNew(s.k, org, newId);
    const fixed = (SITE_FIXED_BLOCKS as readonly string[]).includes(s.k);
    blocks.push({ ...b, w: fixed ? 12 : widthOf(s.w), bg: bgOf(s.bg), h: s.h ?? 0 });
  }
  return {
    tpl: tpl.id,
    // Чего нет в теме шаблона — по умолчанию (как рисует прототип): иначе черновик не сохранить.
    theme: { ...SITE_THEME_DEFAULT, ...tpl.theme },
    blocks,
    btns: siteButtonsNew(newId),
    seo: { title: '', desc: '', img: null },
  };
}

export type SiteSnapshotProblem =
  | 'head_first'
  | 'foot_last'
  | 'fixed_once'
  | 'one_block'
  | 'block_id'
  | 'button_id'
  | 'head_buttons'
  | 'items_max';

/**
 * Правила всего снимка, которых не видно по одному блоку: шапка первая и подвал последний, по одному разу
 * (`SITE_FIXED`), блоки «по одному» (`SITE_ONE`), номера без повторов, до 3 кнопок в шапке, предел карточек.
 */
export function siteSnapshotProblems(snap: {
  blocks: readonly { id: string; k: SiteBlockKind; items?: readonly unknown[] }[];
  btns: readonly { id: string; head: boolean }[];
}): SiteSnapshotProblem[] {
  const out: SiteSnapshotProblem[] = [];
  const { blocks, btns } = snap;
  if (blocks[0]?.k !== 'head') out.push('head_first');
  if (blocks[blocks.length - 1]?.k !== 'foot') out.push('foot_last');
  const fixed = blocks.filter((b) => (SITE_FIXED_BLOCKS as readonly string[]).includes(b.k));
  if (fixed.length !== 2 || fixed[0]?.k === fixed[1]?.k) out.push('fixed_once');
  if (siteOneDuplicates(blocks).length) out.push('one_block');
  if (new Set(blocks.map((b) => b.id)).size !== blocks.length) out.push('block_id');
  if (new Set(btns.map((b) => b.id)).size !== btns.length) out.push('button_id');
  if (btns.filter((b) => b.head).length > SITE_LIMITS.headButtons) out.push('head_buttons');
  if (blocks.some((b) => (b.items?.length ?? 0) > siteItemsMax(b.k))) out.push('items_max');
  return out;
}
