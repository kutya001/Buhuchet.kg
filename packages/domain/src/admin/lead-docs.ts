import type { RdKind } from '../contractors/regdocs';
import { FILE_NAME_MAX_LENGTH, fileUploadProblem } from '../files/files';
import type { OrgLegalForm } from '../org/legal-form';
import { slugOf } from '../org/slug';
import type { LeadStatus } from './leads';

/*
 * Документы заявки с лендинга (доработки 14.11.2026, блок 1): регистрация организации по выписке и
 * свидетельству. Файлы видит только администратор платформы; после «Одобрить» они переходят в «Файловый
 * менеджер» новой организации с источником «Заявка на подключение».
 */

/** Виды документов: ИП — «Свидетельство ГНС»; ОсОО — «Выписка» и «Свидетельство Минюста». */
export const LEAD_DOC_KINDS = ['gns_cert', 'extract', 'minjust_cert'] as const;
export type LeadDocKind = (typeof LEAD_DOC_KINDS)[number];

/** Ключ словаря с названием документа (тексты лендинга прототипа v114: `land.f.doc.<вид>`). */
export const LEAD_DOC_TEXT_KEYS: Readonly<Record<LeadDocKind, string>> = {
  gns_cert: 'land.f.doc.gns',
  extract: 'land.f.doc.vyp',
  minjust_cert: 'land.f.doc.mj',
};

/** Какие документы обязательны для формы. */
export const LEAD_DOCS_BY_FORM: Readonly<Record<OrgLegalForm, readonly LeadDocKind[]>> = {
  ip: ['gns_cert'],
  osoo: ['extract', 'minjust_cert'],
};

/** Тип PDF документа заявки (основной путь: только PDF заполняет поля формы сам). */
export const LEAD_DOC_CONTENT_TYPE = 'application/pdf';

/*
 * Документ фотографией (доработки 19.12.2026, П11; прототип v211 ldKind, ldDocErr): каждый документ —
 * один PDF или до 5 фото JPG, PNG, HEIC, WEBP, каждое до 20 МБ. Вид файла — по первым байтам, а не по
 * имени: браузер называет его при загрузке, сервер сверяет первые байты файла в хранилище с названным.
 * Из фото поля формы сами не заполняются.
 */

/** Виды файла документа заявки: PDF и фото. */
export const LEAD_DOC_FORMATS = ['pdf', 'jpg', 'png', 'heic', 'webp'] as const;
export type LeadDocFormat = (typeof LEAD_DOC_FORMATS)[number];

/** Тип содержимого по виду файла: с ним файл хранится и открывается. */
export const LEAD_DOC_FORMAT_TYPES: Readonly<Record<LeadDocFormat, string>> = {
  pdf: LEAD_DOC_CONTENT_TYPE,
  jpg: 'image/jpeg',
  png: 'image/png',
  heic: 'image/heic',
  webp: 'image/webp',
};

/** Все допустимые типы содержимого документов заявки (ограничения таблиц). */
export const LEAD_DOC_CONTENT_TYPES = LEAD_DOC_FORMATS.map((f) => LEAD_DOC_FORMAT_TYPES[f]);

/** Вид файла по типу содержимого; чужой тип — null. */
export function leadDocFormatOfType(contentType: string): LeadDocFormat | null {
  return LEAD_DOC_FORMATS.find((f) => LEAD_DOC_FORMAT_TYPES[f] === contentType) ?? null;
}

/** Фото на один документ — не больше 5 (выписка бывает на нескольких страницах). */
export const LEAD_PHOTO_MAX = 5;

/** Сколько первых байтов нужно, чтобы узнать вид файла. */
export const LEAD_DOC_MAGIC_BYTES = 16;

const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'heim', 'heis', 'mif1', 'msf1']);

/**
 * Вид файла по первым байтам (прототип v211 ldKind): «%PDF-» — PDF; FF D8 FF — JPG; 89 «PNG» — PNG;
 * «RIFF» … «WEBP» — WEBP; «ftyp» с маркой HEIC или HEIF — HEIC. Иначе — null.
 */
export function leadDocFormat(head: Uint8Array): LeadDocFormat | null {
  const s = (a: number, b: number) => String.fromCharCode(...head.slice(a, b));
  if (head.length >= 5 && s(0, 5) === '%PDF-') return 'pdf';
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpg';
  if (head.length >= 4 && head[0] === 0x89 && s(1, 4) === 'PNG') return 'png';
  if (head.length >= 12 && s(0, 4) === 'RIFF' && s(8, 12) === 'WEBP') return 'webp';
  if (head.length >= 12 && s(4, 8) === 'ftyp' && HEIC_BRANDS.has(s(8, 12))) return 'heic';
  return null;
}

/** Ошибка выбранных файлов одного документа (прототип v211 ldDocErr): ключ словаря. */
export type LeadDocsProblem = 'land.e.big' | 'land.e.pdf' | 'land.e.mix' | 'land.e.photo5';

/**
 * Проверка выбранных файлов одного документа по порядку прототипа v211 (ldDocErr): файл больше 20 МБ →
 * «Файл больше 20 МБ»; не PDF и не фото → «Только PDF или фото…»; PDF вместе с другими файлами →
 * «Приложите один PDF или до 5 фото»; больше 5 фото → «Не больше 5 фото».
 */
export function leadDocsProblem(
  files: readonly { size: number; format: LeadDocFormat | null }[],
): LeadDocsProblem | null {
  if (files.some((f) => f.size > LEAD_DOC_MAX_BYTES)) return 'land.e.big';
  if (files.some((f) => !f.format)) return 'land.e.pdf';
  if (files.some((f) => f.format === 'pdf') && files.length > 1) return 'land.e.mix';
  if (files.length > LEAD_PHOTO_MAX) return 'land.e.photo5';
  return null;
}

/**
 * Поля заявки вписываются вручную (прототип v211 ldManual): среди документов есть фото или разбор не
 * распознал ни один документ. Тогда руководитель и юридический адрес обязательны (`land.e.head`,
 * `land.e.addr`); название и ИНН обязательны всегда.
 */
export function leadDocsManual(docs: readonly { contentType: string; doc: unknown }[]): boolean {
  return docs.some((d) => d.contentType !== LEAD_DOC_CONTENT_TYPE) || !docs.some((d) => d.doc);
}

/** Файлы отклонённой заявки удаляются через 7 дней после отказа, неразобранной — через 30 дней. */
export const LEAD_DOCS_KEEP_REJECTED_DAYS = 7;
export const LEAD_DOCS_KEEP_DAYS = 30;

/** Второй шаг в браузере, отправившем короткую заявку: сутки (как черновик документов и ссылка на бота). */
export const LEAD_DOCS_STEP_HOURS = 24;
/** Ссылка администратора «Запросить документы» действует 30 дней (прототип v215 LEAD_KEEP). */
export const LEAD_DOCS_LINK_DAYS = 30;
/** Попыток приложить документы вторым шагом за час с одного адреса. */
export const LEAD_DOCS_IP_LIMIT = 20;
/** Открытий ссылки «Запросить документы» за час с одного адреса. */
export const LEAD_DOCS_OPEN_IP_LIMIT = 60;
/** Как отправлена ссылка на второй шаг. */
export const LEAD_DOCS_WAYS = ['whatsapp', 'telegram'] as const;
export type LeadDocsWay = (typeof LEAD_DOCS_WAYS)[number];

/** Страница второго шага по ссылке администратора (прототип leadDocsUrl: buhuchet.kg/docs/<ключ>). */
export const leadDocsPath = (key: string) => `/docs/${key}`;

/** Пределы данных, найденных в документах (заявитель правит их до отправки). */
export const LEAD_ADDRESS_MAX = 300;
export const LEAD_HEAD_MAX = 200;

/*
 * Загрузка документов с лендинга (прототип v114 modules/lead-docs.js: ldDocErr, ldParse, ldCheck).
 * Документ кладётся в хранилище по подписанной ссылке до отправки заявки и сразу разбирается на сервере
 * тем же разбором, что «Из свидетельства и выписки» карточки контрагента, — без распознавания сканов
 * (ТЗ: «скан без текстового слоя — поля пустые и заполняются вручную»). Документы одной формы до
 * отправки связаны черновиком: номер черновика знает только браузер заявителя.
 */

/** Вид документа заявки по виду, который узнал разбор: свидетельство ИП, выписка, свидетельство Минюста. */
export const LEAD_DOC_OF_RD = {
  ipsv: 'gns_cert',
  vyp: 'extract',
  svid: 'minjust_cert',
} as const satisfies Record<RdKind, LeadDocKind>;

/** Предел файла документа заявки — 20 МБ (решение заказчика 14.11.2026; у фото — тот же, П11). */
export const LEAD_DOC_MAX_BYTES = 20 * 1024 * 1024;

/** Окончания имени по виду файла: первое — то, что дописывается к имени без подходящего окончания. */
const LEAD_DOC_EXTS: Readonly<Record<LeadDocFormat, readonly string[]>> = {
  pdf: ['.pdf'],
  jpg: ['.jpg', '.jpeg'],
  png: ['.png'],
  heic: ['.heic', '.heif'],
  webp: ['.webp'],
};

/**
 * Имя, под которым документ заявки хранится и потом переходит в «Файловый менеджер» организации:
 * содержимое проверено по первым байтам, поэтому и имя оканчивается на окончание этого вида — иначе
 * «Выписка.bat» с «%PDF-» в начале скачивалась бы как программа («Выписка.bat» → «Выписка.bat.pdf»,
 * «скан» → «скан.pdf», фото «IMG_1» → «IMG_1.jpg»). Имя со знаками смены направления письма,
 * управляющими знаками, «/» и «\» или с точкой в конце — null (так маскируют «…bat» под «…pdf»), как у
 * файлов со страницы контрагента (`fileUploadProblem`).
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#И-10
export function leadDocStoredName(raw: string, format: LeadDocFormat = 'pdf'): string | null {
  const name = raw.trim();
  if (fileUploadProblem({ name, size: 0 }) === 'file_name_invalid') return null;
  const exts = LEAD_DOC_EXTS[format];
  if (exts.some((e) => name.toLowerCase().endsWith(e))) return name;
  const ext = exts[0]!;
  return name.slice(0, FILE_NAME_MAX_LENGTH - ext.length) + ext;
}

/**
 * Файлов в черновике — не больше, чем видов документов, по 5 фото на вид (новый выбор файлов
 * документа заменяет прежние файлы этого документа).
 */
export const LEAD_DRAFT_DOCS_MAX = LEAD_DOC_KINDS.length * LEAD_PHOTO_MAX;

/** Черновик, который не стал заявкой, удаляется вместе с файлами через сутки. */
export const LEAD_DRAFT_HOURS = 24;

/**
 * Начать загрузку файла документа: не больше 30 за час с одного адреса (у ОсОО — до 10 фото на форму и
 * повторы; было 10 — до фото в заявке, П11).
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#О-196
export const LEAD_UPLOAD_LIMIT = 30;
/**
 * Прочитать файл документа (PDF — разобрать, фото — проверить первые байты): не больше 40 за час с одного
 * адреса и по одному одновременно (было 20 — до фото в заявке, П11).
 */
export const LEAD_READ_LIMIT = 40;
export const LEAD_READ_WINDOW_SECONDS = 3600;
/**
 * Разборов документов со всех адресов за час: разбор идёт в процессе сайта, с многих адресов его не
 * загрузить. Столько же, сколько начатых загрузок со всех адресов: прочитанный документ второй раз не
 * разбирается.
 */
export const LEAD_READ_ALL_LIMIT = 300;
/** Начатых загрузок со всех адресов за час: место в хранилище не забить с многих адресов сразу. */
export const LEAD_UPLOAD_ALL_LIMIT = 300;
/** Разбор одного документа на лендинге — не дольше 20 секунд (без распознавания сканов). */
export const LEAD_READ_TIMEOUT_MS = 20_000;

/** Что нашёл разбор документов формы (прототип `LD.found`): данные, ничего, документы разных организаций. */
export const LEAD_DOCS_FOUND = ['found', 'none', 'diff'] as const;
export type LeadDocsFound = (typeof LEAD_DOCS_FOUND)[number];

/** Поля формы, которые заполняются из документов (прототип `LD_REG`). */
export interface LeadDocValues {
  firm: string;
  inn: string;
  okpo: string;
  head: string;
  address: string;
}

const text = (v: string | number | undefined) => (v === undefined ? '' : String(v).trim());

/**
 * Итог разбора документов формы для лендинга (прототип ldParse): из итога `rdToCp` — название, ИНН,
 * ОКПО, руководитель и юридический адрес; документы разных организаций — `diff` без данных; ничего не
 * нашлось — `none`.
 */
export function leadDocValues(
  out: { err: string } | { err: null; res: { v: Partial<Record<string, string | number>> } } | null,
): { found: LeadDocsFound; values: LeadDocValues } {
  const v = out && out.err === null ? out.res.v : {};
  const values: LeadDocValues = {
    firm: text(v.name),
    inn: text(v.inn),
    okpo: text(v.okpo),
    head: text(v.head),
    address: text(v.addr),
  };
  if (out?.err === 'diff') {
    return { found: 'diff', values: { firm: '', inn: '', okpo: '', head: '', address: '' } };
  }
  return { found: Object.values(values).some(Boolean) ? 'found' : 'none', values };
}

/** Каких документов формы не хватает (прототип ldCheck): по порядку формы. */
export function leadDocsMissing(form: OrgLegalForm, kinds: readonly LeadDocKind[]): LeadDocKind[] {
  return LEAD_DOCS_BY_FORM[form].filter((k) => !kinds.includes(k));
}

/** ИНН организации — 14 цифр (прототип ldCheck: `land.e.inn`). */
export const LEAD_INN_PATTERN = /^[0-9]{14}$/;

/*
 * «Одобрить» (прототип v114 ldApproveWhy, ldApproveDlg): заявка с документами становится организацией и
 * её владельцем; неактивна с причиной.
 */

/** Почему «Одобрить» неактивна — по порядку проверок прототипа. */
export const LEAD_APPROVE_REFUSALS = [
  'lead_org_exists',
  'lead_rejected',
  'lead_no_telegram',
  'lead_docs_gone',
  'lead_docs_pending',
  'lead_inn_invalid',
  'lead_inn_taken',
] as const;
export type LeadApproveRefusal = (typeof LEAD_APPROVE_REFUSALS)[number];

export interface LeadApproveState {
  hasOrg: boolean;
  status: LeadStatus;
  /** Заявитель подключил Telegram (нажал «Старт» в боте). */
  tgLinked: boolean;
  /** Состояние документов: загружены, ещё копируются, удалены по сроку (null). */
  docsState: 'ready' | 'pending' | null;
  inn: string | null;
  /** Организация с этим ИНН уже есть на платформе. */
  innTaken: boolean;
}

export function leadApproveRefusal(s: LeadApproveState): LeadApproveRefusal | null {
  if (s.hasOrg) return 'lead_org_exists';
  if (s.status === 'rejected') return 'lead_rejected';
  if (!s.tgLinked) return 'lead_no_telegram';
  if (s.docsState === null) return 'lead_docs_gone';
  if (s.docsState !== 'ready') return 'lead_docs_pending';
  if (!s.inn || !LEAD_INN_PATTERN.test(s.inn)) return 'lead_inn_invalid';
  if (s.innTaken) return 'lead_inn_taken';
  return null;
}

/** Тексты причин и отказов «Одобрить» (сервер и экран берут один текст; `{inn}`, `{name}`). */
export const LEAD_APPROVE_MESSAGES: Record<
  LeadApproveRefusal | 'lead_has_docs' | 'lead_no_docs',
  string
> = {
  lead_org_exists: 'По заявке уже создана организация',
  lead_rejected: 'Заявка отклонена: сначала снимите «Отказ»',
  lead_no_telegram: 'Заявитель ещё не подключил Telegram',
  lead_docs_gone: 'Файлы заявки удалены: срок хранения истёк',
  lead_docs_pending: 'Документы заявки не загрузились',
  lead_inn_invalid: 'ИНН — 14 цифр',
  lead_inn_taken: 'Организация с ИНН {inn} уже есть на платформе: «{name}»',
  lead_has_docs: 'У заявки с документами организацию создаёт «Одобрить»',
  lead_no_docs: 'У заявки без документов организацию создаёт «Создать организацию»',
};

/** Тексты отказов загрузки и чтения документа формы заявки (сервер и экран берут один текст). */
export const LEAD_UPLOAD_MESSAGES = {
  lead_upload_limit: 'Слишком много загрузок за час. Попробуйте позже',
  lead_read_busy: 'Документ ещё читается',
  lead_read_limit: 'Слишком много документов за час. Попробуйте позже',
  lead_upload_missing: 'Файл не загрузился. Попробуйте ещё раз',
  lead_doc_mix: 'Приложите один PDF или до 5 фото',
  lead_doc_photo5: 'Не больше 5 фото',
} as const;

/** Длина логина, который подставляется в окне «Одобрить» (прототип ldLoginOf: 24 знака). */
const LEAD_LOGIN_BASE_MAX = 24;

/**
 * Логин владельца в окне «Одобрить» (прототип ldLoginOf): латиницей по имени заявителя (нет — по
 * фирме, иначе `owner`), дефисы — точками; занятый — с номером: `nurlan.kasymov2`.
 */
export function leadOwnerLogin(
  name: string,
  firm: string,
  taken: (login: string) => boolean,
): string {
  const base = leadOwnerLoginBase(name, firm);
  let login = base;
  for (let n = 2; taken(login) && n < 1000; n++) login = `${base}${n}`;
  return login;
}

/** Основа логина владельца без номера (прототип ldLoginOf): по ней сервер ищет занятые логины. */
export function leadOwnerLoginBase(name: string, firm: string): string {
  return (
    (slugOf(name || firm || 'owner') || 'owner')
      .replace(/-+/g, '.')
      .replace(/^\.+|\.+$/g, '')
      .slice(0, LEAD_LOGIN_BASE_MAX)
      .replace(/\.+$/, '') || 'owner'
  );
}
