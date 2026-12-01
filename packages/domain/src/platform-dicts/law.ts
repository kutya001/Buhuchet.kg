/*
 * Ссылки на закон у налогов, видов отчётов, режимов, льгот и ставок единого налога и справочник «Акты и
 * редакции» (доработки 30.11.2026, ТЗ «Ссылки на закон у налогов и отчётов»; прототип v181
 * modules/law-links.js, admin/law-admin.js). Ссылка — акт, место в нём («ст. 423»), сверенная редакция и
 * адрес этой редакции; `exact = false` — откроется не сама статья, а место `opensAt` («глава 25»).
 */

/** Справочники, у записей которых есть ссылки на закон (столбец `law_links.dict`). */
export const LAW_LINK_DICTS = ['taxes', 'en_rates', 'report_types', 'regimes', 'benefits'] as const;
export type LawLinkDict = (typeof LAW_LINK_DICTS)[number];

/** Ключ акта: латиница и цифры, с буквы (прототип `lawActDlg`: «nk», «pkiReg»). */
export const LAW_ACT_KEY_RE = /^[A-Za-z][A-Za-z0-9]*$/;

/**
 * Адрес ссылки и акта — только https без пробелов, кавычек и угловых скобок (прототип `lawHttps`; ТЗ, блок
 * 5, пункт 1). Иначе ссылки нет: подпись показывается текстом с пометкой «адрес уточняется».
 */
export const LAW_URL_RE = /^https:\/\/[^\s"'<>]+$/i;

/** Адрес, годный для ссылки, или пусто. */
export function lawHttps(url: string | null | undefined): string | null {
  const u = (url ?? '').trim();
  return LAW_URL_RE.test(u) ? u : null;
}

/** Редакция «ДД.ММ.ГГГГ» прототипа → дата `YYYY-MM-DD`; пусто — без редакции; неверная — `undefined`. */
export function lawEditionDate(ed: string | null | undefined): string | null | undefined {
  const v = (ed ?? '').trim();
  if (!v) return null;
  const m = /^(\d\d)\.(\d\d)\.(\d{4})$/.exec(v);
  if (!m) return undefined;
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? undefined : iso;
}

/** Дата `YYYY-MM-DD` → «ДД.ММ.ГГГГ», как редакция на экране и в подписи ссылки. */
export function lawEditionText(date: string | null | undefined): string {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(date ?? '');
  return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
}

/* ───────────── Админка: акты и ссылки (этап 1, П6–П9) ───────────── */

/**
 * Управляющие знаки и знаки смены направления письма (U+200E/F, U+202A–U+202E, U+2066–U+2069): в адресе,
 * месте, «Куда откроется» и названиях акта не принимаются — с ними подпись ссылки можно подделать (U+202E
 * переворачивает «ст. 423»). Тот же набор проверяет база (миграция 0184). `LAW_BAD_CHARS_LINES` — для
 * примечания акта: переводы строк и табуляция в нём можно.
 */
export const LAW_BAD_CHARS =
  // eslint-disable-next-line no-control-regex -- управляющие знаки и есть то, что ищем
  /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
export const LAW_BAD_CHARS_LINES =
  // eslint-disable-next-line no-control-regex -- то же, кроме переводов строк и табуляции
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

/** Пределы длины — как проверки базы (миграция 0184). */
export const LAW_LIMITS = {
  place: 200,
  opensAt: 200,
  url: 500,
  name: 500,
  shortName: 200,
  editionLaw: 300,
  note: 2000,
  /** Ссылок у одной записи (номер ссылки в Excel — до двух цифр). */
  links: 99,
} as const;

/** Ссылка на закон записи справочника: редакция — дата `YYYY-MM-DD`, пусто — без редакции. */
export interface LawLinkValue {
  /** Ключ акта из «Актов и редакций». */
  act: string;
  place: string;
  edition: string | null;
  url: string | null;
  /** Ведёт на саму статью; нет — откроется место `opensAt` (может быть пустым). */
  exact: boolean;
  opensAt: string;
  verify: boolean;
}

/** Акт для правил перевода и подписи. */
export interface LawActValue {
  key: string;
  name: string;
  shortName: string;
  edition: string | null;
  editionLaw: string;
  url: string | null;
  note: string;
  /** Номер редакции на сайте Минюста по дате «ДД.ММ.ГГГГ». */
  editions: Readonly<Record<string, number>>;
}

/** Что не так с полем ссылки или акта; `long` — длиннее предела `LAW_LIMITS`. */
export type LawProblem =
  | 'act'
  | 'place'
  | 'edition'
  | 'url'
  | 'chars'
  | 'long'
  | 'key_empty'
  | 'key_bad'
  | 'key_taken'
  | 'short'
  | 'name';

export type LawLinkField = 'act' | 'place' | 'edition' | 'url' | 'opensAt';
export type LawActField = 'key' | 'shortName' | 'name' | 'edition' | 'editionLaw' | 'url' | 'note';

const tooLong = (v: string | null | undefined, max: number) => (v ?? '').length > max;

/** Ссылка из формы или файла: поля в виде, в котором их сохранит база (пробелы по краям убраны). */
export function lawLinkClean(l: LawLinkValue): LawLinkValue {
  const opensAt = l.opensAt.trim();
  return {
    act: l.act.trim(),
    place: l.place.trim(),
    edition: l.edition || null,
    url: (l.url ?? '').trim() || null,
    // «Куда откроется» заполнено — ссылка не на саму статью (прототип lawEditDlg: `exact: l.at ? false : …`).
    exact: opensAt ? false : l.exact,
    opensAt,
    verify: l.verify,
  };
}

/**
 * Проверка ссылки (прототип lawEditDlg «Сохранить», DX.lawlinks): акт из справочника и место обязательны,
 * редакция — дата, адрес — только https (пусто — «адрес уточняется»), без управляющих знаков и не длиннее
 * пределов. Те же правила — у метода API и у базы.
 */
export function lawLinkProblems(
  l: LawLinkValue,
  acts: ReadonlySet<string>,
): Partial<Record<LawLinkField, LawProblem>> {
  const out: Partial<Record<LawLinkField, LawProblem>> = {};
  if (!l.act || !acts.has(l.act)) out.act = 'act';
  if (!l.place.trim()) out.place = 'place';
  else if (LAW_BAD_CHARS.test(l.place)) out.place = 'chars';
  else if (tooLong(l.place, LAW_LIMITS.place)) out.place = 'long';
  if (l.edition !== null && lawEditionDate(lawEditionText(l.edition)) !== l.edition) {
    out.edition = 'edition';
  }
  if (l.url) {
    if (LAW_BAD_CHARS.test(l.url)) out.url = 'chars';
    else if (!lawHttps(l.url)) out.url = 'url';
    else if (tooLong(l.url, LAW_LIMITS.url)) out.url = 'long';
  }
  if (LAW_BAD_CHARS.test(l.opensAt)) out.opensAt = 'chars';
  else if (tooLong(l.opensAt, LAW_LIMITS.opensAt)) out.opensAt = 'long';
  return out;
}

/**
 * Проверка акта (прототип lawActDlg «Сохранить», DX.acts): ключ — латиница и цифры, у нового — не занят;
 * короткое и полное название обязательны; редакция — дата; адрес — только https; без управляющих знаков.
 */
export function lawActProblems(
  a: LawActValue,
  opts: { isNew: boolean; keys: ReadonlySet<string> },
): Partial<Record<LawActField, LawProblem>> {
  const out: Partial<Record<LawActField, LawProblem>> = {};
  if (!a.key) out.key = 'key_empty';
  else if (!LAW_ACT_KEY_RE.test(a.key) || a.key.length > 40) out.key = 'key_bad';
  else if (opts.isNew && opts.keys.has(a.key)) out.key = 'key_taken';
  const text = (f: 'shortName' | 'name' | 'editionLaw', max: number, empty?: LawProblem) => {
    const v = a[f];
    if (!v.trim() && empty) out[f] = empty;
    else if (LAW_BAD_CHARS.test(v)) out[f] = 'chars';
    else if (tooLong(v, max)) out[f] = 'long';
  };
  text('shortName', LAW_LIMITS.shortName, 'short');
  text('name', LAW_LIMITS.name, 'name');
  text('editionLaw', LAW_LIMITS.editionLaw);
  if (a.edition !== null && lawEditionDate(lawEditionText(a.edition)) !== a.edition) {
    out.edition = 'edition';
  }
  if (a.url) {
    if (LAW_BAD_CHARS.test(a.url)) out.url = 'chars';
    else if (!lawHttps(a.url)) out.url = 'url';
    else if (tooLong(a.url, LAW_LIMITS.url)) out.url = 'long';
  }
  if (LAW_BAD_CHARS_LINES.test(a.note)) out.note = 'chars';
  else if (tooLong(a.note, LAW_LIMITS.note)) out.note = 'long';
  return out;
}

/**
 * Номера редакций акта после сохранения (прототип lawActDlg): адрес с «/edition/<номер>/» даёт номер
 * редакции акта — его запоминает справочник, по нему потом переводятся ссылки.
 */
export function lawActEditions(
  editions: Readonly<Record<string, number>>,
  edition: string | null,
  url: string | null,
): Record<string, number> {
  const id = /\/edition\/(\d+)\//.exec(url ?? '');
  const out = { ...editions };
  if (edition && id) out[lawEditionText(edition)] = Number(id[1]);
  return out;
}

/**
 * Можно ли переводить ссылки на редакцию акта (прототип lawCanMove): у акта есть редакция и https-адрес —
 * иначе подпись редакции разошлась бы с открываемой страницей.
 */
export function lawCanMove(a: Pick<LawActValue, 'edition' | 'url'> | null | undefined): boolean {
  return !!(a && a.edition && lawHttps(a.url));
}

/**
 * Ссылка на текущей редакции акта (прототип lawMove): в адресе меняется номер редакции, место статьи на
 * странице («/ru#st_423») остаётся; адрес устроен иначе — адрес акта, «откроется: начало акта» и
 * «Сверить». Перевести нельзя (`lawCanMove`) — null.
 */
export function lawMove(
  l: LawLinkValue,
  a: Pick<LawActValue, 'edition' | 'url'>,
  startText: string,
): LawLinkValue | null {
  if (!lawCanMove(a)) return null;
  const actUrl = lawHttps(a.url)!;
  const m = editionParts(actUrl, false);
  const n = editionParts(l.url ?? '', true);
  const out: LawLinkValue = { ...l, edition: a.edition };
  if (m && n && m[0] === n[0]) return { ...out, url: `${n[0]}${m[1]}${n[2]}` };
  return { ...out, url: actUrl, exact: false, opensAt: l.opensAt || startText, verify: true };
}

/**
 * Адрес по последнему «/edition/<цифры>»: начало с «/edition/», номер редакции и остаток (с «/» или пусто,
 * если `tail` не обязателен). То же, что `^(.*\/edition\/)(\d+)(\/.*)?$` прототипа, но без регулярного
 * выражения: у него время растёт полиномом на адресе из повторов «/edition/0/» (CodeQL).
 */
function editionParts(url: string, tail: boolean): [string, string, string] | null {
  if (/[\n\r\u2028\u2029]/.test(url)) return null;
  const mark = '/edition/';
  for (let i = url.lastIndexOf(mark); i >= 0; i = i > 0 ? url.lastIndexOf(mark, i - 1) : -1) {
    const from = i + mark.length;
    let to = from;
    while (to < url.length && url[to]! >= '0' && url[to]! <= '9') to++;
    if (to > from && (to === url.length ? !tail : url[to] === '/'))
      return [url.slice(0, from), url.slice(from, to), url.slice(to)];
  }
  return null;
}

/** Подпись ссылки: «Налоговый кодекс, ст. 423 · ред. 06.08.2026» (прототип lawLabel). */
export function lawLabel(
  l: Pick<LawLinkValue, 'act' | 'place' | 'edition'>,
  actShort: string | undefined,
  edText: (ed: string) => string,
): string {
  const name = `${actShort || l.act}${l.place ? `, ${l.place}` : ''}`;
  return l.edition ? `${name} · ${edText(lawEditionText(l.edition))}` : name;
}

/** Серые пометки (прототип lawMarks): адреса нет — «адрес уточняется»; не на статью — «откроется: …»; «сверить». */
export type LawMark = { kind: 'no_url' } | { kind: 'opens'; at: string } | { kind: 'verify' };

export function lawMarks(l: Pick<LawLinkValue, 'url' | 'exact' | 'opensAt' | 'verify'>): LawMark[] {
  const out: LawMark[] = [];
  if (!lawHttps(l.url)) out.push({ kind: 'no_url' });
  else if (!l.exact && l.opensAt) out.push({ kind: 'opens', at: l.opensAt });
  if (l.verify) out.push({ kind: 'verify' });
  return out;
}

/**
 * Справочник записи в «Истории изменений» Админки (`platform_audit_log.entity_id` — «<справочник>:<код>»):
 * виды отчётов — `types`, ставки ЕН — `enrates`, остальные — как в `law_links.dict`.
 */
export const LAW_HISTORY_DICT: Readonly<Record<LawLinkDict, string>> = {
  taxes: 'taxes',
  en_rates: 'enrates',
  report_types: 'types',
  regimes: 'regimes',
  benefits: 'benefits',
};

/** Код строки файла «Ссылки на закон»: «код записи#номер ссылки» (прототип DX.lawlinks). */
export function lawLinkCode(code: string): { record: string; n: number } | null {
  const m = /^(.+)#(\d{1,2})$/.exec(code.trim());
  return m && Number(m[2]) >= 1 ? { record: m[1]!, n: Number(m[2]) } : null;
}

/**
 * «Ведёт на саму статью» у ссылки из строки файла (прототип DX.lawlinks `upd`, `add`): «Куда откроется»
 * заполнено — нет; у новой ссылки без него — да; очистили «Куда откроется» — да; иначе — как было.
 * `exact` — не столбец файла, поэтому правило ставит загрузка до записи, а откат возвращает как было.
 */
export function lawIoExact(
  before: { opensAt?: unknown; exact?: unknown } | undefined,
  after: { opensAt?: unknown },
): boolean {
  if (String(after.opensAt ?? '').trim()) return false;
  if (!before) return true;
  if (String(before.opensAt ?? '').trim()) return true;
  return before.exact !== false;
}
