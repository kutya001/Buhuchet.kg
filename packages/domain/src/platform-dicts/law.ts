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
