/*
 * Справочник «БИК банков» (ТЗ «Справочники платформы» → «БИК банков», «Моя организация» → «Реквизиты»;
 * прототип v107–v108 core/bik.js; аудит 06.12.2026, Н-73): БИК участников платёжной системы КР по данным
 * НБКР. Первые три цифры БИК — код банка, головной офис — «<код>001»; у провайдера банка «Код банка в
 * БИК». В «Расчётном счёте» организации БИК вписывается первым: банк и филиал определяются сами.
 */

/** «Тип участника» (прототип `BIK_T`). */
export const BIK_KINDS = ['НБКР', 'Банк', 'Филиал банка', 'ЦК КР', 'Нерезидент'] as const;
export type BikKind = (typeof BIK_KINDS)[number];

/** «Статус»; пусто — НБКР статус не указал, такой БИК ведёт себя как активный (прототип `BIK_ST`). */
export const BIK_STATUSES = [
  'Активный',
  'Введены ограничения',
  'Приостановлен',
  'Закрыт',
  '',
] as const;
export type BikStatus = (typeof BIK_STATUSES)[number];

export const BIK_CLOSED: BikStatus = 'Закрыт';
/** «Активный»: у такого БИК статус в списке и под полем не показывается. */
export const BIK_ACTIVE: BikStatus = 'Активный';

/** Тип участника строкой списка (прототип `bikItem`): банк — «головной офис», филиал — без подписи. */
export function bikKindNote(kind: BikKind): 'head' | 'branch' | 'other' {
  return kind === 'Банк' ? 'head' : kind === 'Филиал банка' ? 'branch' : 'other';
}

/** Запись справочника, как её видят форма реквизита и плитка «Справочников». */
export interface BikEntry {
  bik: string;
  swift: string;
  kind: BikKind;
  name: string;
  address: string;
  status: BikStatus;
  /** «БИК преемника»: у закрытого — куда перешли счета. */
  successor: string | null;
  /** Ссылка на «Банковские провайдеры»; нет — провайдер ищется по «Коду банка в БИК». */
  bankCode: string | null;
}

/** Провайдер банка с «Кодом банка в БИК» (3 цифры, только у банков). */
export interface BikBank {
  code: string;
  name: string;
  bikCode?: string | null;
}

/** Только цифры (прототип `bikNorm`). */
export const bikDigits = (value: string | null | undefined): string =>
  String(value ?? '').replace(/\D/g, '');

/** Запись по шести цифрам; иначе null (прототип `bikFind`). */
export function bikFind(
  list: readonly BikEntry[],
  value: string | null | undefined,
): BikEntry | null {
  const code = bikDigits(value);
  return code.length === 6 ? (list.find((x) => x.bik === code) ?? null) : null;
}

/** Головной офис банка: «<код>001» (прототип `bikHead`). */
export function bikHead(list: readonly BikEntry[], bik: string): BikEntry | null {
  const head = `${bikDigits(bik).slice(0, 3)}001`;
  return list.find((x) => x.bik === head) ?? null;
}

/** Провайдер банка для БИК: по ссылке записи, иначе по «Коду банка в БИК» (прототип `bikProv`). */
export function bikProvider<B extends BikBank>(
  entry: BikEntry | null,
  banks: readonly B[],
): B | null {
  if (!entry) return null;
  const linked = entry.bankCode ? banks.find((b) => b.code === entry.bankCode) : undefined;
  return linked ?? banks.find((b) => !!b.bikCode && b.bikCode === entry.bik.slice(0, 3)) ?? null;
}

/** Строка под полем: головной банк · филиал · адрес (прототип `bikLine`). */
export function bikLine(list: readonly BikEntry[], entry: BikEntry): string {
  const head = entry.kind === 'Филиал банка' ? bikHead(list, entry.bik) : null;
  return [head && head !== entry ? head.name : '', entry.name, entry.address]
    .filter(Boolean)
    .join(' · ');
}

/** Итог проверки БИК в «Расчётном счёте» (прототип `bikCheck`). */
export interface BikCheck<B extends BikBank = BikBank> {
  /** Запись справочника; null — БИК не найден. */
  entry: BikEntry | null;
  /** Провайдер банка: найден — банк подставляется и заблокирован. */
  provider: B | null;
  /** Ошибка поля: сохранить нельзя. */
  error: 'bik_required' | 'bik_invalid' | 'bik_closed' | null;
  /** Преемник закрытого БИК, если он есть в справочнике: «Подставить <код>». */
  successor: string | null;
  /** Предупреждение: сохранить можно. */
  warning: 'bik_unknown' | 'bik_restricted' | null;
}

export function bikCheck<B extends BikBank>(
  list: readonly BikEntry[],
  banks: readonly B[],
  value: string | null | undefined,
): BikCheck<B> {
  const typed = String(value ?? '').trim();
  const none = { entry: null, provider: null, successor: null, warning: null };
  if (!typed) return { ...none, error: 'bik_required' };
  if (!/^\d{6}$/.test(typed)) return { ...none, error: 'bik_invalid' };
  const entry = bikFind(list, typed);
  if (!entry) return { ...none, error: null, warning: 'bik_unknown' };
  const provider = bikProvider(entry, banks);
  if (entry.status === BIK_CLOSED) {
    const next = entry.successor ? bikFind(list, entry.successor) : null;
    return {
      entry,
      provider,
      error: 'bik_closed',
      successor: next ? next.bik : null,
      warning: null,
    };
  }
  const restricted = entry.status === 'Введены ограничения' || entry.status === 'Приостановлен';
  return {
    entry,
    provider,
    error: null,
    successor: null,
    warning: restricted ? 'bik_restricted' : null,
  };
}

/**
 * Счёт, похоже, другого банка: первые три цифры счёта не совпадают с кодом банка в БИК (прототип
 * `bikAccWarn`); сохранить можно.
 */
export function bikAccountMismatch(bik: string, accountNo: string): boolean {
  const code = bik.trim();
  const digits = bikDigits(accountNo);
  return /^\d{6}$/.test(code) && digits.length >= 3 && digits.slice(0, 3) !== code.slice(0, 3);
}

/** Текст для поиска: без регистра, «ё», кавычек, скобок и дефисов (прототип `bikTxt`). */
export function bikSearchText(value: string | null | undefined): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[«»"'“”„()]/g, ' ')
    .replace(/[-–—.,/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Сколько строк показывает выпадающий список поиска. */
export const BIK_SEARCH_LIMIT = 50;

/**
 * Поиск БИК (прототип v108 `bikSearch`): цифры — по началу БИК; текст — все слова запроса в названии,
 * банке-провайдере или адресе, в любом порядке; запрос без пробелов тоже находит («мбанк»). Порядок:
 * головные офисы и НБКР раньше филиалов, совпадение в названии раньше совпадения только в адресе; закрытые
 * БИК не предлагаются. `total` — сколько нашлось всего.
 */
export function bikSearch<B extends BikBank>(
  list: readonly BikEntry[],
  banks: readonly B[],
  query: string,
  limit = BIK_SEARCH_LIMIT,
): { rows: BikEntry[]; total: number } {
  const text = bikSearchText(query);
  if (!text) return { rows: [], total: 0 };
  const open = list.filter((x) => x.status !== BIK_CLOSED);
  let hits: [number, BikEntry][];
  const digits = text.replace(/ /g, '');
  if (/^\d+$/.test(digits)) {
    hits = open.filter((x) => x.bik.startsWith(digits)).map((x) => [x.bik === digits ? 0 : 1, x]);
  } else {
    const words = text.split(' ');
    hits = [];
    for (const x of open) {
      const name = bikSearchText(x.name);
      const bank = bikSearchText(bikProvider(x, banks)?.name);
      const all = `${name} ${bank} ${bikSearchText(x.address)}`;
      const joined = all.replace(/ /g, '').includes(digits);
      if (!joined && !words.every((w) => all.includes(w))) continue;
      const head = x.kind === 'Банк' || x.kind === 'НБКР' ? 0 : 2;
      const inName = joined || words.every((w) => name.includes(w) || bank.includes(w)) ? 0 : 4;
      hits.push([head + inName + (words.length > 1 && !joined ? 1 : 0), x]);
    }
  }
  hits.sort((a, b) => a[0] - b[0] || (a[1].bik < b[1].bik ? -1 : 1));
  return { rows: hits.slice(0, limit).map((h) => h[1]), total: hits.length };
}

/**
 * Отметка счёта организации в карточке (прототип v176 `orgAccCards`): «БИК закрыт» или «БИК не из
 * справочника»; null — БИК в справочнике и действует.
 */
export function bikMark(
  list: readonly BikEntry[],
  bik: string | null,
): 'closed' | 'unknown' | null {
  if (!bik) return null;
  const entry = bikFind(list, bik);
  if (!entry) return 'unknown';
  return entry.status === BIK_CLOSED ? 'closed' : null;
}
