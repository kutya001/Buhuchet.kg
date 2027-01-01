/**
 * Файлы записей (ТЗ «Файловый менеджер»; прототип modules/services.js — блок «Файлы» записи `filesBox`,
 * modules/files.js — правила): файл до 20 МБ, свой файл удаляется без права в течение суток, чужой — с
 * правом «Удалять файлы». Сам файл лежит в хранилище S3, в базе — его описание и запись, к которой он
 * прикреплён (источник).
 */

/** Файл — не больше 20 МБ (прототип modules/files.js, uploadDlg: `x.size > 20*1048576`). */
export const FILE_MAX_BYTES = 20 * 1048576;

/** Имя файла — не длиннее 255 символов, как в файловых системах. */
export const FILE_NAME_MAX_LENGTH = 255;

/** Ссылка на скачивание живёт 15 минут, как ссылка на логотип. */
export const FILE_LINK_SECONDS = 15 * 60;

/**
 * Ссылка на загрузку — 2 минуты: браузер начинает загрузку сразу (хранилище проверяет срок в начале
 * запроса, большой файл успеет), а файл, уже показанный в записи, этой ссылкой потом не подменить.
 */
export const FILE_UPLOAD_LINK_SECONDS = 2 * 60;

/** Не больше 300 начатых загрузок в час от одного пользователя: незаконченные лежат в хранилище сутки. */
export const FILE_UPLOADS_PER_HOUR = 300;

const DAY_MS = 86_400_000;

/** Свой файл можно удалить без права «Удалять файлы» в течение суток после загрузки (ТЗ). */
export const FILE_OWN_DELETE_MS = DAY_MS;

/** Незаконченная загрузка (файл так и не дошёл до хранилища) убирается через сутки. */
export const FILE_PENDING_TTL_MS = DAY_MS;

/**
 * Начатую замену файла можно сохранить в течение часа: позже загрузка-замена — как несуществующая.
 * Срок заведомо меньше `FILE_PENDING_TTL_MS`, поэтому сохранение замены не встречается с очисткой
 * незаконченных загрузок (она стирает объект из хранилища, а замена перенесла бы его ключ в файл).
 */
export const FILE_REPLACE_TTL_MS = DAY_MS / 24;

/**
 * Свои папки файлов организации (доработки 19.12.2026, П9; прототип v211 `organization.folders`):
 * имя папки — до 60 символов, у организации — не больше 50 своих папок.
 */
export const FILE_FOLDER_NAME_MAX = 60;
export const FILE_FOLDERS_MAX = 50;
/** Глубина своих папок — до 5 уровней (доработки 20.12.2026, мини П1; прототип v214 `FD_DEPTH`). */
export const FILE_FOLDER_DEPTH_MAX = 5;
/**
 * Значки своей папки (доработки 20.12.2026, мини П2; прототип v214 `FD_ICONS`): 16 значков из набора программы,
 * первый — обычная папка (по умолчанию; в базе — пусто).
 */
export const FILE_FOLDER_ICONS = [
  'folder',
  'star',
  'briefcase',
  'building',
  'landmark',
  'wallet',
  'coins',
  'users',
  'calendar',
  'archive',
  'shield',
  'chart',
  'image',
  'book',
  'file',
  'key',
] as const;
export type FileFolderIcon = (typeof FILE_FOLDER_ICONS)[number];

/**
 * Источник файла — к какой записи он прикреплён (столбец «Источник» Файлового менеджера). Модуль, у
 * записей которого есть блок «Файлы», добавляет сюда свой вид (одна строка на модуль, по порядку
 * модулей ТЗ) и подключает его в API (`FILE_SOURCES` в packages/api). «manual» — «Загружен вручную»:
 * файл без записи, общий файл организации.
 */
export const FILE_SOURCE_KINDS = [
  'manual',
  // Контрагент (задача 2.17): свидетельство и выписка, по которым он создан «Из свидетельства и выписки».
  'contractor',
  // Файл от контрагента (доработки 14.11.2026, блок 2): принятый из «Отправленных файлов» — файл
  // контрагента с источником «От контрагента»; записи нет, как у документов контрагента.
  'sent_file',
  'report',
  // Деньги по отчётам (задача 2.19): скрин перевода к поступлению, платёжное поручение к оплате налога.
  'receipt',
  'tax_payment',
  // Плата за обслуживание (задача 2.21): скрин перевода, квитанция к оплате. В «Файловом менеджере» и
  // во вкладке «Файлы» карточки их нет — как в прототипе (allFiles без FEEPAYS).
  'fee_payment',
  // Финансовые операции (задача 2.22): файлы списания, возврата, перевода и обратной записи. В «Файловом
  // менеджере» их нет — как в прототипе (allFiles: только поступления и оплаты налогов).
  'money_operation',
  // Разовая услуга и её оплаты (задача 2.22): в «Файловом менеджере» — вид «Разовая услуга».
  'one_off_service',
  'one_off_service_payment',
  // Проект контрагента (задача 2.26): блок «Файлы» карточки проекта, в «Файловом менеджере» — «Проект».
  'project',
  // Оплата по проекту — транш (задача 2.26): «Файлы: платёжка, чек»; в «Файловом менеджере» — «Проект».
  'project_payment',
  'task',
  'indicator_value',
  // Заявка на подключение (доработки 14.11.2026, блок 1): документы заявки с лендинга, переданные
  // организации при «Одобрить»; записи нет, загрузил — владелец.
  'lead',
  // «Управленческий учёт» (доработки 01.01.2027): счёт и чек к расходу фирмы, договор работника. В «Файловом
  // менеджере» их нет: расходы видит только maView, договоры — только право на зарплату.
  'firm_expense',
  'pay_terms',
] as const;
export type FileSourceKind = (typeof FILE_SOURCE_KINDS)[number];

/**
 * Ещё одна ссылка файла — запись контрагента без копии файла (доработки 16.11.2026, блок 2; таблица
 * `file_links`): любой файл контрагента — принятый чек, накладная, акт, сверка — прикрепляется ссылкой
 * к поступлению, оплате налога или за обслуживание, другой денежной или финансовой операции, разовой
 * услуге, проекту и его оплате, отчёту (пункт 9). У задач ссылки нет — файлы задач видят только
 * участники задачи. Источник самого файла не меняется («От контрагента»).
 */
export const FILE_LINK_SOURCE_KINDS = [
  'report',
  'receipt',
  'tax_payment',
  'fee_payment',
  'money_operation',
  'one_off_service',
  'one_off_service_payment',
  'project',
  'project_payment',
] as const satisfies readonly FileSourceKind[];
export type FileLinkSourceKind = (typeof FILE_LINK_SOURCE_KINDS)[number];

/**
 * Какие файлы прикрепляются ссылкой (`file_links`, триггер `file_links_file_guard` миграции 0157): файлы
 * самого контрагента без записи — «Загружен вручную» к контрагенту, «Из свидетельства и выписки», «От
 * контрагента». Файл чужой записи (задачи, оплаты за обслуживание…) — нет: у него своя видимость.
 */
export const FILE_LINKABLE_FILE_KINDS = [
  'manual',
  'contractor',
  'sent_file',
] as const satisfies readonly FileSourceKind[];

export function isFileSourceKind(value: string): value is FileSourceKind {
  return (FILE_SOURCE_KINDS as readonly string[]).includes(value);
}

/** Тексты отказов (прототип: «Файл больше 20 МБ», подсказка у «Удалить»). */
export const FILE_MESSAGES = {
  file_too_large: 'Файл больше 20 МБ',
  file_type_forbidden: 'Такие файлы не загружаются: программы, сценарии и веб-страницы',
  file_name_invalid: 'Неверное имя файла',
  file_delete_forbidden:
    'Нужно право «Удалять файлы»: свой файл можно удалить без права в течение суток',
  file_not_uploaded: 'Файл не загрузился. Попробуйте ещё раз',
  file_upload_limit: 'Слишком много загрузок за час. Попробуйте позже',
  files_off: 'Файлы в карточках выключены в учётной политике',
  // Окно «Изменить файл» (прототип v95 `fileEditDlg`).
  file_name_empty: 'Укажите название файла',
  file_name_chars: 'В названии нельзя использовать знаки \\ / : * ? " < > |',
  file_name_long: 'Название длиннее 255 знаков',
  file_replace_forbidden:
    'Заменить файл может тот, у кого есть право «Удалять файлы»; свой файл — в течение суток после загрузки',
  file_no_preview: 'Этот файл не открывается в окне: скачайте его',
  // Тип по содержимому (доработки 14.11.2026, блок 2): «Акт.pdf», а внутри не PDF.
  file_content_mismatch:
    'Содержимое файла не совпадает с его типом. Проверьте файл и отправьте снова',
} as const;
export type FileProblem = keyof typeof FILE_MESSAGES;

/** Расширение файла без точки, строчными; null — расширения нет (как `fext` прототипа). */
export function fileExtension(name: string): string | null {
  const i = name.lastIndexOf('.');
  if (i <= 0 || i === name.length - 1) return null;
  return name.slice(i + 1).toLowerCase();
}

/**
 * Что не загружается: программы и сценарии, веб-страницы и картинки SVG — такой файл выполнит код,
 * если его открыть. Остальное — любое: договоры, выписки, отчёты, таблицы, картинки, архивы.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#Г-1
export const FILE_BLOCKED_EXTENSIONS: ReadonlySet<string> = new Set([
  'exe', 'msi', 'msp', 'com', 'scr', 'pif', 'cpl', 'dll', 'sys', 'lnk', 'reg', 'inf',
  'bat', 'cmd', 'ps1', 'psm1', 'vbs', 'vbe', 'js', 'jse', 'mjs', 'cjs', 'wsf', 'wsh', 'hta',
  'jar', 'sh', 'bash', 'app', 'dmg', 'pkg', 'apk', 'deb', 'rpm',
  'html', 'htm', 'xhtml', 'xht', 'shtml', 'mht', 'mhtml', 'svg', 'svgz',
  'php', 'phtml', 'asp', 'aspx', 'jsp',
  'chm', 'iso', 'img', 'vhd', 'vhdx', 'msc', 'url', 'scf', 'xll', 'ws', 'wsc', 'sct',
  'appx', 'msix', 'appinstaller', 'application', 'jnlp', 'settingcontent-ms', 'library-ms',
  'searchconnector-ms', 'ps1xml', 'ps2', 'ps2xml', 'psc1', 'psc2', 'psd1', 'msh', 'msh1', 'msh2',
  'mshxml', 'msh1xml', 'msh2xml', 'py', 'pyw', 'pyc', 'pyo', 'pl', 'rb', 'vb', 'vbp', 'one', 'iqy',
  'slk', 'mde', 'mda', 'accde', 'ade', 'adp', 'website', 'desktop', 'gadget', 'diagcab',
]); // prettier-ignore

/** Тип содержимого по расширению: под ним файл лежит в хранилище и отдаётся при скачивании. */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  rtf: 'application/rtf',
  txt: 'text/plain',
  csv: 'text/csv',
  xml: 'application/xml',
  zip: 'application/zip',
  rar: 'application/vnd.rar',
  '7z': 'application/x-7z-compressed',
};

/**
 * Тип содержимого файла — по расширению, а не по заголовку браузера (браузер может не знать тип или
 * назвать его как угодно); неизвестное — `application/octet-stream`.
 */
export function fileContentType(name: string): string {
  return CONTENT_TYPES[fileExtension(name) ?? ''] ?? 'application/octet-stream';
}

/**
 * Управляющие символы и разделители пути — в имени файла их не бывает; знаки смены направления текста
 * показали бы в списке другое имя (программа выглядела бы как «.pdf»); точка в конце — Windows её срезает
 * при сохранении, и «Акт.exe.» стал бы программой.
 */
// eslint-disable-next-line no-control-regex
const BAD_NAME = /[\u0000-\u001f\u007f/\\\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]|\.$/;

/** Что не так с загружаемым файлом: имя, тип, затем размер. */
export function fileUploadProblem(file: { name: string; size: number }): FileProblem | null {
  const name = file.name.trim();
  if (!name || name.length > FILE_NAME_MAX_LENGTH || BAD_NAME.test(name)) {
    return 'file_name_invalid';
  }
  if (FILE_BLOCKED_EXTENSIONS.has(fileExtension(name) ?? '')) return 'file_type_forbidden';
  return file.size > FILE_MAX_BYTES ? 'file_too_large' : null;
}

/**
 * Название и расширение файла (прототип v95 `fileEditDlg`, `cut`): «Договор.pdf» → «Договор» и «.pdf»;
 * без расширения — всё имя и пустая строка. Окно «Изменить файл» меняет только название.
 */
export function fileNameParts(name: string): [base: string, ext: string] {
  const i = name.lastIndexOf('.');
  return i > 0 ? [name.slice(0, i), name.slice(i)] : [name, ''];
}

/**
 * Примечание к файлу, как его хранят: пробелы и переносы — одним пробелом (прототип `fNoteClean`);
 * управляющие знаки (в том числе нулевой, который база не принимает) — тоже пробелом.
 */
export function cleanFileNote(note: string): string {
  // eslint-disable-next-line no-control-regex
  return note.replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim();
}

/** Знаки, которых не бывает в названии файла на диске (прототип v95 `fileEditDlg`). */
const NAME_FORBIDDEN = /[\\/:*?"<>|]/;

/**
 * Что не так с новым названием файла (окно «Изменить файл», прототип v95 `fileEditDlg`): `base` —
 * название без расширения, `ext` — расширение файла с точкой (прежнее, при замене — нового файла):
 * его правка не меняет, иначе у файла сменился бы тип. Название, из-за которого расширение стало бы
 * другим («Акт.exe» у файла без расширения), — неверное имя.
 */
export function fileRenameProblem(base: string, ext: string): FileProblem | null {
  const name = base.replace(/\s+/g, ' ').trim();
  if (!name) return 'file_name_empty';
  if (NAME_FORBIDDEN.test(name)) return 'file_name_chars';
  const full = name + ext;
  if (full.length > FILE_NAME_MAX_LENGTH) return 'file_name_long';
  if (fileNameParts(full)[1] !== ext) return 'file_name_invalid';
  return fileUploadProblem({ name: full, size: 0 });
}

/**
 * Размер для показа (прототип `fmtSize`): до 1 МБ — целые КБ, дальше — МБ с одним знаком после
 * запятой. Подпись единицы — из словаря (`files.size.kb`, `files.size.mb`).
 */
export function fileSizeParts(bytes: number): { value: string; unit: 'kb' | 'mb' } {
  if (bytes < 1048576) return { value: String(Math.round(bytes / 1024)), unit: 'kb' };
  return { value: (bytes / 1048576).toFixed(1).replace('.', ','), unit: 'mb' };
}

/** Можно ли удалить файл: свой — в течение суток после загрузки, чужой и старый — только с правом. */
export function fileDeleteRefusal(
  file: { uploadedBy: string | null; uploadedAt: Date },
  actor: { userId: string; canDeleteAny: boolean; now: Date },
): 'file_delete_forbidden' | null {
  if (actor.canDeleteAny) return null;
  const own = file.uploadedBy !== null && file.uploadedBy === actor.userId;
  const fresh = actor.now.getTime() - file.uploadedAt.getTime() < FILE_OWN_DELETE_MS;
  return own && fresh ? null : 'file_delete_forbidden';
}
