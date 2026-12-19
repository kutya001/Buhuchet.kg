import { FILE_FOLDER_NAME_MAX, FILE_FOLDERS_MAX, type FileSourceKind } from './files';

/*
 * Папки файлов (доработки 19.12.2026, П9; прототип v211 modules/files.js — `FMAIN`, `fMainOf`,
 * `fdNameErr`, `fdEditDlg`, `fMoveDlg`): основные папки — по источнику файла, как категории страницы
 * контрагента, их нельзя переименовать и удалить; свои папки — один набор на организацию. Файл стоит в
 * одной папке: своя папка помнится у файла (`files.folder_id`), без неё файл в основной папке.
 */

/** Основные папки по порядку (прототип `FMAIN`): ключ — для фильтра, плашек и подписи из словаря. */
export const FILE_MAIN_FOLDERS = [
  'rep',
  'doc',
  'pay',
  'in',
  'prj',
  'fee',
  'task',
  'from',
  'oth',
] as const;
export type FileMainFolder = (typeof FILE_MAIN_FOLDERS)[number];

/** Значок основной папки (прототип `FMAIN`, третий элемент). */
export const FILE_MAIN_FOLDER_ICONS: Readonly<Record<FileMainFolder, string>> = {
  rep: 'file',
  doc: 'building',
  pay: 'send',
  in: 'wallet',
  prj: 'briefcase',
  fee: 'coins',
  task: 'task',
  from: 'download',
  oth: 'upload',
};

/**
 * Основная папка по виду источника (прототип `FMAIN_K`, `fMainOf`): документы контрагента — «Документы
 * компании», принятые от контрагента — «Файлы от контрагентов», финансовые операции, показатели и
 * документы заявки — «Прочие». Загруженный вручную — по контрагенту: с контрагентом — «Документы
 * компании» (так же его показывает страница контрагента, п. О-7: «Прикрепить» карточки кладёт файл
 * загруженным вручную), без контрагента — «Прочие».
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#О-196
const MAIN_OF: Readonly<Record<FileSourceKind, FileMainFolder>> = {
  manual: 'oth',
  contractor: 'doc',
  sent_file: 'from',
  report: 'rep',
  receipt: 'in',
  tax_payment: 'pay',
  fee_payment: 'fee',
  money_operation: 'oth',
  one_off_service: 'prj',
  one_off_service_payment: 'prj',
  project: 'prj',
  project_payment: 'prj',
  task: 'task',
  indicator_value: 'oth',
  lead: 'oth',
};

export function fileMainFolder(kind: string, contractorId: string | null): FileMainFolder {
  if (kind === 'manual') return contractorId ? 'doc' : 'oth';
  return Object.hasOwn(MAIN_OF, kind) ? MAIN_OF[kind as FileSourceKind] : 'oth';
}

/** Ключ своей папки — `f:<номер>` (прототип: `'f:' + id`), основной — её ключ. */
export const OWN_FOLDER_PREFIX = 'f:';

export function fileFolderKey(main: FileMainFolder, folderId: string | null): string {
  return folderId ? `${OWN_FOLDER_PREFIX}${folderId}` : main;
}

export function isFileMainFolder(value: string): value is FileMainFolder {
  return (FILE_MAIN_FOLDERS as readonly string[]).includes(value);
}

/** Управляющие и невидимые символы (нулевой ширины, смены направления, NUL) — как у отображаемого имени. */
const HIDDEN_CHARS = /[\p{Cc}\p{Cf}]/gu;

/**
 * Название папки одной строкой: пробелы и переносы — одним пробелом (прототип `fdEditDlg`). Сверх прототипа
 * (защита — по более строгому, как `displayName`): невидимые символы убраны, буквы — в одной записи (NFC),
 * чтобы «Отчёты» с невидимым знаком или смены направления не выглядела как другая папка.
 */
export function cleanFolderName(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(HIDDEN_CHARS, (c) => (/\s/.test(c) ? ' ' : ''))
    .replace(/\s+/g, ' ')
    .trim();
}

/** Тексты отказов окна «Новая папка» / «Переименовать папку» (прототип `fdNameErr`, `fdEditDlg`). */
export const FOLDER_MESSAGES = {
  folder_name_empty: 'Впишите название папки',
  folder_name_long: `Название длиннее ${FILE_FOLDER_NAME_MAX} знаков`,
  folder_name_taken: 'Папка с таким названием уже есть',
  folders_max: `Не больше ${FILE_FOLDERS_MAX} своих папок: удалите ненужную`,
  folder_not_found: 'Такой папки нет: её удалили. Обновите страницу',
} as const;
export type FolderProblem = keyof typeof FOLDER_MESSAGES;

/**
 * Что не так с названием своей папки (прототип `fdNameErr`): пустое, длиннее 60 знаков, совпадает (без
 * учёта регистра) с другой своей папкой или с основной, новая папка сверх 50. `name` — уже очищенное
 * (`cleanFolderName`); `others` — названия других своих папок организации, `mains` — названия основных
 * папок из словаря.
 */
export function folderNameProblem(
  name: string,
  o: { others: readonly string[]; mains: readonly string[]; creating: boolean },
): FolderProblem | null {
  if (!name) return 'folder_name_empty';
  if (name.length > FILE_FOLDER_NAME_MAX) return 'folder_name_long';
  const low = name.toLowerCase();
  if ([...o.others, ...o.mains].some((n) => n.toLowerCase() === low)) return 'folder_name_taken';
  if (o.creating && o.others.length >= FILE_FOLDERS_MAX) return 'folders_max';
  return null;
}
